package br.com.radiorp;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Pedidos comuns ao servidor (conta, senha, convite). Nunca chamar na linha principal. */
final class Http {
  static final class Erro extends Exception {
    final String codigo;
    final int status;

    Erro(String codigo, String mensagem, int status) {
      super(mensagem);
      this.codigo = codigo;
      this.status = status;
    }
  }

  private Http() {}

  /** Aceita "radio.exemplo.com" ou "https://…" e devolve no formato certo. */
  static String normalizar(String texto) throws Erro {
    String t = texto.trim().replaceAll("/+$", "");
    if (t.isEmpty()) throw new Erro("SERVIDOR", "Informe o endereço do servidor em \"Configurações avançadas\".", 0);
    boolean local = t.replaceFirst("^https?://", "").matches("^(localhost|127\\.|10\\.0\\.2\\.2)([:/.].*|\\d.*)?$");
    if (!t.matches("^https?://.*")) t = (local ? "http://" : "https://") + t;
    if (t.startsWith("http://") && !local) throw new Erro("SERVIDOR", "Este endereço não é seguro. Use um endereço que comece com https://.", 0);
    if (!t.matches("^https?://[A-Za-z0-9.-]+(:\\d+)?$")) throw new Erro("SERVIDOR", "O endereço do servidor não é válido.", 0);
    return t;
  }

  static JSONObject pedir(String base, String token, String metodo, String caminho, JSONObject corpo) throws Erro {
    int status;
    String texto;
    HttpURLConnection c = null;
    try {
      c = (HttpURLConnection) new URL(base + caminho).openConnection();
      c.setRequestMethod(metodo);
      c.setConnectTimeout(10_000);
      c.setReadTimeout(12_000);
      if (token != null) c.setRequestProperty("Authorization", "Bearer " + token);
      if (corpo != null) {
        c.setRequestProperty("Content-Type", "application/json");
        c.setDoOutput(true);
        c.getOutputStream().write(corpo.toString().getBytes(StandardCharsets.UTF_8));
      }
      status = c.getResponseCode();
      InputStream i = status < 400 ? c.getInputStream() : c.getErrorStream();
      ByteArrayOutputStream b = new ByteArrayOutputStream();
      byte[] d = new byte[8_192];
      for (int n; i != null && (n = i.read(d)) > 0; ) b.write(d, 0, n);
      texto = b.toString("UTF-8");
    } catch (IOException e) {
      throw new Erro("REDE", "Não consegui falar com o servidor. Confira sua internet.", 0);
    } finally {
      if (c != null) c.disconnect();
    }
    JSONObject j;
    try {
      // As listas do painel vêm sem nome; aqui viram {"lista": […]}.
      j = texto.startsWith("[") ? new JSONObject().put("lista", new JSONArray(texto)) : new JSONObject(texto);
    } catch (JSONException e) {
      throw new Erro("ERRO", "O endereço respondeu, mas não parece ser um servidor do Rádio RP.", status);
    }
    if (status >= 400) throw new Erro(j.optString("codigo", "ERRO"), j.optString("erro", "O servidor teve um problema. Tente de novo."), status);
    return j;
  }
}
