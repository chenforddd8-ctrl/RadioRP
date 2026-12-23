package br.com.radiorp;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.URI;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Executor;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import javax.net.ssl.SSLParameters;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * A linha com o servidor: o mesmo protocolo de packages/shared/src/conexao.ts, sobre um WebSocket.
 * Todos os métodos são chamados na linha de execução "principal", e todos os avisos chegam nela.
 */
final class Linha {
  interface Ouvinte {
    void conectou();
    void caiu();
    void recusada(String codigo, String erro);
    void evento(String nome, Object dados);
    void voz(long canal, long pessoa, boolean inicio, byte[] som);
  }
  /** Recebe a resposta do servidor, ou null se ela não veio a tempo. */
  interface Resposta {
    void veio(JSONObject r);
  }

  private static final int LIMITE_FILA = 32_000;
  private static final int MAX_MENSAGEM = 4 * 1024 * 1024;
  private static final SecureRandom SORTEIO = new SecureRandom();

  private final String url;
  private final String token;
  private final Executor principal;
  private final Ouvinte ouvinte;
  private final ScheduledExecutorService relogio = Executors.newSingleThreadScheduledExecutor();
  private final Map<Integer, Pendente> pendentes = new HashMap<>();
  private Tentativa atual;
  private ScheduledFuture<?> prazo;
  private int proximo = 1;
  private long espera = 500;
  private boolean encerrada;
  boolean conectada;

  private static final class Pendente {
    Resposta quem;
    ScheduledFuture<?> prazo;
  }

  Linha(String url, String token, Executor principal, Ouvinte ouvinte) {
    this.url = url;
    this.token = token;
    this.principal = principal;
    this.ouvinte = ouvinte;
  }

  void abrir() {
    if (encerrada || atual != null) return;
    Tentativa t = new Tentativa();
    atual = t;
    prazo = daquiA(8_000, () -> caiu(t));
    t.start();
  }
  /** A linha parou de responder: derruba e tenta de novo. */
  void reiniciar() {
    if (atual != null) caiu(atual);
  }
  void encerrar() {
    if (encerrada) return;
    encerrada = true;
    if (prazo != null) prazo.cancel(false);
    if (atual != null) caiu(atual);
    relogio.shutdownNow();
  }

  private ScheduledFuture<?> daquiA(long ms, Runnable f) {
    return relogio.schedule(() -> principal.execute(f), ms, TimeUnit.MILLISECONDS);
  }

  private void caiu(Tentativa t) {
    if (atual != t) return;
    atual = null;
    prazo.cancel(false);
    t.fechar();
    conectada = false;
    List<Pendente> soltos = new ArrayList<>(pendentes.values());
    pendentes.clear();
    for (Pendente p : soltos) {
      p.prazo.cancel(false);
      p.quem.veio(null);
    }
    if (!encerrada) {
      // Um pouco de sorteio evita que todo mundo volte no mesmo instante.
      prazo = daquiA((long) (espera * (0.75 + SORTEIO.nextDouble() * 0.5)), this::abrir);
      espera = Math.min(4_000, espera * 2);
    }
    ouvinte.caiu();
  }

  // ------------------------------------------------------------ Mensagens
  private void texto(Tentativa t, String s) {
    if (atual != t) return;
    try {
      JSONArray m = new JSONArray(s);
      String nome = m.getString(0);
      switch (nome) {
        case "#": {
          Pendente p = pendentes.remove(m.getInt(1));
          if (p == null) return;
          p.prazo.cancel(false);
          p.quem.veio(m.getJSONObject(2));
          return;
        }
        case "pronto":
          prazo.cancel(false);
          espera = 500;
          conectada = true;
          ouvinte.conectou();
          return;
        case "recusada": {
          JSONObject d = m.getJSONObject(1);
          encerrada = true;
          ouvinte.recusada(d.optString("codigo"), d.optString("erro"));
          caiu(t);
          relogio.shutdownNow();
          return;
        }
        default:
          ouvinte.evento(nome, m.opt(1));
      }
    } catch (JSONException e) {
      // Mensagem fora do formato: ignorada, como no app do computador.
    }
  }

  void mandar(String evento, JSONObject dados) {
    if (conectada) atual.mandarTexto(new JSONArray().put(evento).put(dados).toString());
  }
  void pedir(String evento, JSONObject dados, long limiteMs, Resposta quem) {
    if (!conectada) {
      quem.veio(null);
      return;
    }
    int n = proximo++;
    Pendente p = new Pendente();
    p.quem = quem;
    p.prazo = daquiA(limiteMs, () -> {
      if (pendentes.remove(n) != null) quem.veio(null);
    });
    pendentes.put(n, p);
    atual.mandarTexto(new JSONArray().put(evento).put(dados).put(n).toString());
  }
  /** Se a internet não está dando conta, o pedaço é descartado em vez de atrasar os próximos. */
  void mandarVoz(long canal, boolean inicio, byte[] som) {
    if (!conectada || atual.naFila.get() > LIMITE_FILA) return;
    ByteBuffer b = ByteBuffer.allocate(6 + som.length).order(ByteOrder.LITTLE_ENDIAN);
    b.put((byte) 1).put((byte) (inicio ? 1 : 0)).putInt((int) canal).put(som);
    atual.mandar(2, b.array());
  }

  // ------------------------------------------------------------ WebSocket (RFC 6455)
  private final class Tentativa extends Thread {
    final AtomicInteger naFila = new AtomicInteger();
    private final ExecutorService escritor = Executors.newSingleThreadExecutor();
    private volatile Socket socket;
    private volatile OutputStream saida;
    private volatile boolean fechada;

    Tentativa() {
      super("radio-linha");
      setDaemon(true);
    }

    @Override
    public void run() {
      try {
        ler(conectar());
      } catch (Exception e) {
        // Qualquer falha de rede tem o mesmo tratamento: tentar de novo.
      }
      principal.execute(() -> caiu(this));
    }

    private DataInputStream conectar() throws Exception {
      URI u = URI.create(url);
      boolean seguro = "https".equals(u.getScheme());
      int porta = u.getPort() > 0 ? u.getPort() : seguro ? 443 : 80;
      Socket s = new Socket();
      socket = s;
      s.connect(new InetSocketAddress(u.getHost(), porta), 7_000);
      s.setTcpNoDelay(true);
      // O app pergunta ao servidor a cada 3 s. Este tempo todo sem nada é linha morta.
      s.setSoTimeout(15_000);
      if (seguro) {
        SSLSocket t = (SSLSocket) ((SSLSocketFactory) SSLSocketFactory.getDefault()).createSocket(s, u.getHost(), porta, true);
        SSLParameters p = t.getSSLParameters();
        p.setEndpointIdentificationAlgorithm("HTTPS"); // confere se o certificado é mesmo deste endereço
        t.setSSLParameters(p);
        socket = t;
        t.startHandshake();
        s = t;
      }
      if (fechada) throw new IOException("fechada");
      byte[] k = new byte[16];
      SORTEIO.nextBytes(k);
      String chave = Base64.getEncoder().encodeToString(k);
      String host = u.getHost() + (u.getPort() > 0 ? ":" + u.getPort() : "");
      OutputStream o = s.getOutputStream();
      o.write(("GET /radio HTTP/1.1\r\nHost: " + host + "\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: " + chave
          + "\r\nSec-WebSocket-Version: 13\r\nUser-Agent: RadioRP-Android\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
      o.flush();
      DataInputStream i = new DataInputStream(new BufferedInputStream(s.getInputStream(), 16_384));
      String cab = cabecalho(i);
      String aceite = Base64.getEncoder().encodeToString(MessageDigest.getInstance("SHA-1")
          .digest((chave + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").getBytes(StandardCharsets.US_ASCII)));
      if (!cab.startsWith("HTTP/1.1 101") || !cab.contains(aceite)) throw new IOException("não é o servidor do rádio");
      saida = o;
      // O token vai na primeira mensagem, e não no endereço, para nunca aparecer em registros de acesso.
      mandarTexto(new JSONArray().put("conta").put(new JSONObject().put("token", token)).toString());
      return i;
    }

    private String cabecalho(InputStream i) throws IOException {
      ByteArrayOutputStream b = new ByteArrayOutputStream();
      int fim = 0;
      while (fim < 4) {
        int c = i.read();
        if (c < 0 || b.size() > 16_384) throw new IOException("resposta estranha");
        b.write(c);
        fim = c == (fim % 2 == 0 ? '\r' : '\n') ? fim + 1 : c == '\r' ? 1 : 0;
      }
      return b.toString("ISO-8859-1");
    }

    private void ler(DataInputStream i) throws IOException {
      ByteArrayOutputStream partes = new ByteArrayOutputStream();
      int tipo = 0;
      while (!fechada) {
        int b0 = i.readUnsignedByte();
        int b1 = i.readUnsignedByte();
        int op = b0 & 15;
        long tam = b1 & 127;
        if (tam == 126) tam = i.readUnsignedShort();
        else if (tam == 127) tam = i.readLong();
        if ((b1 & 128) != 0 || tam < 0 || tam + partes.size() > MAX_MENSAGEM) throw new IOException("quadro inválido");
        byte[] d = new byte[(int) tam];
        i.readFully(d);
        if (op == 8) return;
        if (op == 9) mandar(10, d);
        if (op >= 8) continue;
        if (op != 0) {
          tipo = op;
          partes.reset();
        }
        partes.write(d);
        if ((b0 & 128) == 0) continue;
        byte[] tudo = partes.toByteArray();
        partes.reset();
        if (tipo == 1) {
          String s = new String(tudo, StandardCharsets.UTF_8);
          principal.execute(() -> texto(this, s));
        } else if (tipo == 2 && tudo.length > 10 && tudo[0] == 1) {
          ByteBuffer v = ByteBuffer.wrap(tudo).order(ByteOrder.LITTLE_ENDIAN);
          long canal = v.getInt(2) & 0xffffffffL;
          long pessoa = v.getInt(6) & 0xffffffffL;
          byte[] som = java.util.Arrays.copyOfRange(tudo, 10, tudo.length);
          principal.execute(() -> {
            if (atual == this) ouvinte.voz(canal, pessoa, (tudo[1] & 1) != 0, som);
          });
        }
      }
    }

    void mandarTexto(String s) {
      mandar(1, s.getBytes(StandardCharsets.UTF_8));
    }
    /** Todo quadro que sai do cliente é mascarado, como a norma exige. */
    void mandar(int op, byte[] d) {
      byte[] m = new byte[4];
      SORTEIO.nextBytes(m);
      ByteBuffer b = ByteBuffer.allocate(d.length + 14);
      b.put((byte) (128 | op));
      if (d.length < 126) b.put((byte) (128 | d.length));
      else if (d.length < 65_536) b.put((byte) (128 | 126)).putShort((short) d.length);
      else b.put((byte) (128 | 127)).putLong(d.length);
      b.put(m);
      for (int n = 0; n < d.length; n++) b.put((byte) (d[n] ^ m[n & 3]));
      int total = b.position();
      naFila.addAndGet(total);
      try {
        escritor.execute(() -> {
          try {
            saida.write(b.array(), 0, total);
            saida.flush();
          } catch (IOException e) {
            fecharSocket(); // a leitura percebe e avisa
          } finally {
            naFila.addAndGet(-total);
          }
        });
      } catch (RejectedExecutionException e) {
        // Já foi fechada.
      }
    }

    void fechar() {
      fechada = true;
      if (saida != null) mandar(8, new byte[] {3, (byte) 232});
      try {
        escritor.execute(this::fecharSocket);
      } catch (RejectedExecutionException e) {
        // Já foi fechada.
      }
      escritor.shutdown();
      // Se a rede travou, a despedida não sai: fecha à força para não deixar nada pendurado.
      Thread t = new Thread(() -> {
        try {
          if (!escritor.awaitTermination(1, TimeUnit.SECONDS)) fecharSocket();
        } catch (InterruptedException e) {
          fecharSocket();
        }
      });
      t.setDaemon(true);
      t.start();
    }
    private void fecharSocket() {
      Socket s = socket;
      if (s == null) return;
      try {
        s.close();
      } catch (IOException e) {
        // Já estava fechado.
      }
    }
  }
}
