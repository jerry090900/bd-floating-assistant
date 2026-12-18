package com.bdfloating.floating

import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.WritableMap
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.Reader
import java.net.HttpURLConnection
import java.net.SocketTimeoutException
import java.net.URL
import java.util.Collections
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors

/**
 * Lightweight OpenAI-compatible HTTP client.
 *
 * Runs on background threads with plain HttpURLConnection so streaming (SSE)
 * and abort work the same on every Android version without extra libraries.
 * URLs and JSON bodies are built in TypeScript (src/floating/apiClient.ts).
 */
internal class FloatingAssistantNetworkClient(
  private val emit: (String, WritableMap) -> Unit,
) {
  private data class ParsedContent(val content: String, val error: String?)

  private val executor = Executors.newCachedThreadPool()
  private val active = ConcurrentHashMap<String, HttpURLConnection>()
  private val abortedIds: MutableSet<String> =
    Collections.newSetFromMap(ConcurrentHashMap<String, Boolean>())

  fun stream(
    requestId: String,
    url: String,
    apiKey: String,
    bodyJson: String,
    headersJson: String = "{}",
  ) {
    executor.execute { runStream(requestId, url, apiKey, bodyJson, headersJson) }
  }

  fun abort(requestId: String) {
    val connection = active.remove(requestId) ?: return
    abortedIds.add(requestId)
    runCatching { connection.disconnect() }
  }

  fun shutdown() {
    active.values.forEach { connection -> runCatching { connection.disconnect() } }
    active.clear()
    abortedIds.clear()
    executor.shutdownNow()
  }

  private fun runStream(
    requestId: String,
    url: String,
    apiKey: String,
    bodyJson: String,
    headersJson: String,
  ) {
    var connection: HttpURLConnection? = null
    var finished = false
    try {
      val parsedUrl = URL(url)
      val protocol = parsedUrl.protocol.lowercase()
      if (protocol != "http" && protocol != "https") {
        emitError(requestId, "invalid_url", 0, "")
        finished = true
        return
      }
      val conn = parsedUrl.openConnection() as HttpURLConnection
      connection = conn
      active[requestId] = conn
      if (abortedIds.contains(requestId)) {
        finished = true
        return
      }
      conn.requestMethod = "POST"
      conn.connectTimeout = 20_000
      conn.readTimeout = 180_000
      conn.doOutput = true
      conn.instanceFollowRedirects = true
      conn.setRequestProperty("Content-Type", "application/json; charset=utf-8")
      conn.setRequestProperty("Accept", "text/event-stream, application/json")
      var hasAuthorization = false
      if (headersJson.isNotBlank()) {
        try {
          val headers = JSONObject(headersJson)
          val keys = headers.keys()
          while (keys.hasNext()) {
            val name = keys.next()
            val value = headers.optString(name)
            if (name.isNotBlank() && value.isNotBlank()) {
              val lower = name.lowercase()
              if (lower == "content-type" || lower == "accept" || lower == "content-length") {
                continue
              }
              if (lower == "authorization" || lower == "x-api-key") {
                hasAuthorization = true
              }
              conn.setRequestProperty(name, value)
            }
          }
        } catch (_: Throwable) {
          // Ignore malformed extra headers; the API key fallback still applies.
        }
      }
      if (!hasAuthorization && apiKey.isNotBlank()) {
        conn.setRequestProperty("Authorization", "Bearer $apiKey")
      }
      val payload = bodyJson.toByteArray(Charsets.UTF_8)
      conn.setFixedLengthStreamingMode(payload.size)
      conn.outputStream.use { stream ->
        stream.write(payload)
        stream.flush()
      }

      val status = conn.responseCode
      if (abortedIds.contains(requestId)) {
        finished = true
        return
      }
      if (status < 200 || status >= 300) {
        val errorBody = try {
          conn.errorStream
            ?.bufferedReader(Charsets.UTF_8)
            ?.use { reader -> readLimited(reader, 4000) }
            .orEmpty()
        } catch (_: Throwable) {
          ""
        }
        emitError(requestId, "http", status, errorBody)
        finished = true
        return
      }

      val contentType = conn.getHeaderField("Content-Type").orEmpty().lowercase()
      val input = conn.inputStream
      if (contentType.contains("text/event-stream")) {
        val full = StringBuilder()
        val dataLines = StringBuilder()
        var streamEnded = false
        var streamFailed = false
        BufferedReader(InputStreamReader(input, Charsets.UTF_8)).use { reader ->
          while (!streamEnded && !streamFailed) {
            val line = reader.readLine() ?: break
            if (line.isEmpty()) {
              if (dataLines.isNotEmpty()) {
                val data = dataLines.toString().trim()
                dataLines.setLength(0)
                if (data == "[DONE]") {
                  streamEnded = true
                } else {
                  val parsed = parseEventData(data)
                  if (parsed.error != null) {
                    streamFailed = true
                    emitError(requestId, "http", status, parsed.error)
                  } else if (parsed.content.isNotEmpty()) {
                    if (!abortedIds.contains(requestId)) {
                      full.append(parsed.content)
                      emitChunk(requestId, parsed.content)
                    }
                  }
                }
              }
              continue
            }
            if (line.startsWith("data:")) {
              val value = line.removePrefix("data:").trimStart()
              if (dataLines.isNotEmpty()) {
                dataLines.append("\n")
              }
              dataLines.append(value)
            }
          }
          if (!streamEnded && !streamFailed && dataLines.isNotEmpty()) {
            val data = dataLines.toString().trim()
            if (data == "[DONE]") {
              streamEnded = true
            } else {
              val parsed = parseEventData(data)
              if (parsed.error != null) {
                streamFailed = true
                emitError(requestId, "http", status, parsed.error)
              } else if (
                parsed.content.isNotEmpty() && !abortedIds.contains(requestId)
              ) {
                full.append(parsed.content)
                emitChunk(requestId, parsed.content)
              }
            }
          }
        }
        if (streamFailed || abortedIds.contains(requestId)) {
          finished = true
          return
        }
        emitDone(requestId, full.toString())
        finished = true
      } else {
        val text = input.bufferedReader(Charsets.UTF_8).use { reader ->
          readLimited(reader, 2_000_000)
        }
        if (abortedIds.contains(requestId)) {
          finished = true
          return
        }
        val json = try {
          JSONObject(text)
        } catch (_: Throwable) {
          emitError(
            requestId,
            "bad_response",
            status,
            "The provider sent a response this app could not read.",
          )
          finished = true
          return
        }
        val providerError = extractError(json)
        if (providerError != null) {
          emitError(requestId, "http", status, providerError)
        } else {
          val content = extractContent(json)
          if (content.isEmpty()) {
            emitError(requestId, "empty_reply", status, "")
          } else {
            emitChunk(requestId, content)
            emitDone(requestId, content)
          }
        }
        finished = true
      }
    } catch (error: Throwable) {
      if (abortedIds.contains(requestId)) {
        emitError(requestId, "aborted", 0, "Stopped.")
      } else if (
        error is SocketTimeoutException ||
        error.message?.lowercase()?.contains("timed out") == true
      ) {
        emitError(requestId, "timeout", 0, "The request timed out.")
      } else {
        emitError(requestId, "network", 0, error.message ?: "Network error")
      }
      finished = true
    } finally {
      active.remove(requestId)
      abortedIds.remove(requestId)
      if (!finished) {
        emitError(requestId, "network", 0, "Network error")
      }
      connection?.let { runCatching { it.disconnect() } }
    }
  }

  private fun parseEventData(data: String): ParsedContent {
    return try {
      val json = JSONObject(data)
      val error = extractError(json)
      if (error != null) {
        ParsedContent("", error)
      } else {
        ParsedContent(extractContent(json), null)
      }
    } catch (_: Throwable) {
      // Ignore keep-alive or malformed event lines.
      ParsedContent("", null)
    }
  }

  private fun extractError(json: JSONObject): String? {
    val value = json.opt("error")
    if (value is String && value.isNotBlank()) {
      return value
    }
    if (value is JSONObject) {
      val message = value.optString("message")
      if (message.isNotBlank()) {
        return message
      }
    }
    val detail = json.optString("detail")
    if (detail.isNotBlank()) {
      return detail
    }
    return null
  }

  private fun extractContent(json: JSONObject): String {
    // Anthropic streaming delta: {"type":"content_block_delta","delta":{"text":"..."}}
    val type = json.optString("type")
    if (type == "content_block_delta") {
      val delta = json.optJSONObject("delta")
      if (delta != null) {
        val text = delta.optString("text")
        if (text.isNotEmpty() && text != "null") {
          return text
        }
      }
      return ""
    }
    // Anthropic full reply: {"content":[{"type":"text","text":"..."}]}
    val contentArray = json.optJSONArray("content")
    if (contentArray != null) {
      val builder = StringBuilder()
      for (index in 0 until contentArray.length()) {
        val block = contentArray.optJSONObject(index) ?: continue
        val text = block.optString("text")
        if (text.isNotEmpty() && text != "null") {
          builder.append(text)
        }
      }
      if (builder.isNotEmpty()) {
        return builder.toString()
      }
    }
    val choices = json.optJSONArray("choices") ?: return ""
    val choice = choices.optJSONObject(0) ?: return ""
    val delta = choice.optJSONObject("delta")
    if (delta != null) {
      val content = delta.optString("content")
      if (content.isNotEmpty() && content != "null") {
        return content
      }
    }
    val message = choice.optJSONObject("message")
    if (message != null) {
      val content = message.optString("content")
      if (content.isNotEmpty() && content != "null") {
        return content
      }
    }
    val text = choice.optString("text")
    if (text.isNotEmpty() && text != "null") {
      return text
    }
    return ""
  }

  private fun readLimited(reader: Reader, limit: Int): String {
    val builder = StringBuilder()
    val buffer = CharArray(4096)
    while (builder.length < limit) {
      val count = reader.read(buffer, 0, minOf(buffer.size, limit - builder.length))
      if (count < 0) {
        break
      }
      builder.append(buffer, 0, count)
    }
    return builder.toString()
  }

  private fun emitChunk(requestId: String, delta: String) {
    emit(
      FloatingAssistantEvents.STREAM_CHUNK,
      Arguments.createMap().apply {
        putString("requestId", requestId)
        putString("delta", delta)
      },
    )
  }

  private fun emitDone(requestId: String, content: String) {
    emit(
      FloatingAssistantEvents.STREAM_DONE,
      Arguments.createMap().apply {
        putString("requestId", requestId)
        putString("content", content)
      },
    )
  }

  private fun emitError(
    requestId: String,
    code: String,
    status: Int,
    message: String,
  ) {
    emit(
      FloatingAssistantEvents.STREAM_ERROR,
      Arguments.createMap().apply {
        putString("requestId", requestId)
        putString("code", code)
        putInt("status", status)
        putString("message", message)
      },
    )
  }
}
