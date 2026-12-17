package com.bdfloating.floating

import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.text.InputType
import android.util.TypedValue
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.TextView
import java.util.Locale
import kotlin.math.floor

/**
 * Expandable prompt/reply card. Built in code so the module stays a small
 * folder pair that is easy to copy into BD-ai.
 */
class OverlayAssistantCardView(
  context: Context,
  palette: FloatingAssistantPalette,
  private val callbacks: Callbacks,
) : LinearLayout(context) {

  interface Callbacks {
    fun onSend(prompt: String)
    fun onPlayPause()
    fun onOpenApp()
    fun onCollapse()
    fun onClose()
  }

  private val density = resources.displayMetrics.density
  private var palette: FloatingAssistantPalette = palette

  private val dotView: View
  private val titleView: TextView
  private val collapseButton: TextView
  private val closeButton: TextView
  private val scrollView: ScrollView
  private val replyView: TextView
  private val input: EditText
  private val sendButton: TextView
  private val playPauseButton: TextView
  private val timerView: TextView
  private val progressBar: ProgressBar
  private val openAppButton: TextView

  init {
    orientation = VERTICAL
    setPadding(dp(16), dp(14), dp(16), dp(14))
    elevation = dp(12).toFloat()

    // Header: app dot + title + collapse + close.
    val header = LinearLayout(context).apply {
      orientation = HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
    }
    dotView = View(context)
    header.addView(dotView, LayoutParams(dp(10), dp(10)).apply { marginEnd = dp(8) })

    titleView = TextView(context).apply {
      text = "BD Assistant"
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f)
      setTypeface(typeface, Typeface.BOLD)
      maxLines = 1
    }
    header.addView(titleView, LayoutParams(0, LayoutParams.WRAP_CONTENT, 1f))

    collapseButton = makeIconButton("–", "Collapse assistant") { callbacks.onCollapse() }
    closeButton = makeIconButton("×", "Close floating assistant") { callbacks.onClose() }
    header.addView(collapseButton, LayoutParams(dp(44), dp(44)))
    header.addView(closeButton, LayoutParams(dp(44), dp(44)))
    addView(header, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))

    // Scrollable reply area with a fixed max height so the card stays compact.
    scrollView = ScrollView(context).apply {
      isFillViewport = false
      isVerticalScrollBarEnabled = true
    }
    replyView = TextView(context).apply {
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
      setLineSpacing(dp(3).toFloat(), 1f)
      text = "Ask anything. Mock mode replies right away."
    }
    scrollView.addView(
      replyView,
      ScrollView.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT),
    )
    addView(
      scrollView,
      LayoutParams(LayoutParams.MATCH_PARENT, dp(148)).apply { topMargin = dp(10) },
    )

    // Prompt input + Send.
    val inputRow = LinearLayout(context).apply {
      orientation = HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
    }
    input = EditText(context).apply {
      hint = "Ask BD anything…"
      setSingleLine(true)
      inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
      imeOptions = EditorInfo.IME_ACTION_SEND
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
      maxLines = 1
      setPadding(dp(12), dp(9), dp(12), dp(9))
      setOnEditorActionListener { _, actionId, event ->
        val isEnter = event?.keyCode == KeyEvent.KEYCODE_ENTER && event.action == KeyEvent.ACTION_DOWN
        if (actionId == EditorInfo.IME_ACTION_SEND || isEnter) {
          submitPrompt()
          true
        } else {
          false
        }
      }
    }
    inputRow.addView(input, LayoutParams(0, LayoutParams.WRAP_CONTENT, 1f))
    sendButton = makeTextButton("Send", isPrimary = true) { submitPrompt() }
    inputRow.addView(
      sendButton,
      LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT).apply {
        marginStart = dp(8)
      },
    )
    addView(
      inputRow,
      LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT).apply {
        topMargin = dp(10)
      },
    )

    // Playback row: Play/Pause, m:ss timer, Open App.
    val playbackRow = LinearLayout(context).apply {
      orientation = HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
    }
    playPauseButton = makeTextButton("Play", isPrimary = false) { callbacks.onPlayPause() }
    playbackRow.addView(playPauseButton, LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT))

    timerView = TextView(context).apply {
      text = "0:00 / 0:00"
      typeface = Typeface.MONOSPACE
      setFontFeatureSettings("tnum")
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
      includeFontPadding = false
    }
    playbackRow.addView(
      timerView,
      LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT).apply {
        marginStart = dp(10)
      },
    )
    playbackRow.addView(View(context), LayoutParams(0, 1, 1f))
    openAppButton = makeTextButton("Open App", isPrimary = false) { callbacks.onOpenApp() }
    playbackRow.addView(openAppButton, LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT))
    addView(
      playbackRow,
      LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT).apply {
        topMargin = dp(10)
      },
    )

    // Slim bottom progress bar.
    progressBar = ProgressBar(context, null, android.R.attr.progressBarStyleHorizontal).apply {
      max = PROGRESS_MAX
      isIndeterminate = false
      minimumHeight = dp(4)
    }
    addView(
      progressBar,
      LayoutParams(LayoutParams.MATCH_PARENT, dp(4)).apply { topMargin = dp(8) },
    )

    applyPalette(palette)
    updatePlayback(0.0, 0.0, false)
  }

  private fun dp(value: Int): Int =
    TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value.toFloat(), resources.displayMetrics).toInt()

  private fun rounded(cornerRadius: Int, fillColor: Int, strokeColor: Int, strokeWidth: Int = 0): GradientDrawable =
    GradientDrawable().apply {
      shape = GradientDrawable.RECTANGLE
      cornerRadius = cornerRadius.toFloat()
      setColor(fillColor)
      if (strokeWidth > 0) {
        setStroke(strokeWidth, strokeColor)
      }
    }

  private fun circle(color: Int): GradientDrawable =
    GradientDrawable().apply {
      shape = GradientDrawable.OVAL
      setColor(color)
    }

  private fun makeIconButton(label: String, description: String, onClick: () -> Unit): TextView =
    TextView(context).apply {
      text = label
      contentDescription = description
      gravity = Gravity.CENTER
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 20f)
      setTypeface(typeface, Typeface.BOLD)
      isClickable = true
      isFocusable = true
      setOnClickListener { onClick() }
    }

  private fun makeTextButton(label: String, isPrimary: Boolean, onClick: () -> Unit): TextView =
    TextView(context).apply {
      text = label
      gravity = Gravity.CENTER
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
      setTypeface(typeface, Typeface.BOLD)
      setPadding(dp(12), dp(8), dp(12), dp(8))
      minHeight = dp(40)
      isClickable = true
      isFocusable = true
      isAllCaps = false
      setOnClickListener { onClick() }
      tag = if (isPrimary) "primary" else "secondary"
    }

  private fun submitPrompt() {
    val prompt = input.text?.toString()?.trim().orEmpty()
    if (prompt.isEmpty()) {
      return
    }
    input.setText("")
    callbacks.onSend(prompt)
  }

  fun applyPalette(newPalette: FloatingAssistantPalette) {
    palette = newPalette
    setBackground(rounded(dp(18), palette.surface, palette.border, dp(1)))
    dotView.background = circle(palette.primary)
    titleView.setTextColor(palette.text)
    collapseButton.setTextColor(palette.textSecondary)
    closeButton.setTextColor(palette.textSecondary)
    replyView.setTextColor(palette.text)
    scrollView.setBackgroundColor(palette.surface)
    input.setTextColor(palette.text)
    input.setHintTextColor(palette.textMuted)
    input.setBackground(rounded(dp(12), palette.surfaceLight, palette.border, dp(1)))
    timerView.setTextColor(palette.textSecondary)
    progressBar.progressTintList = ColorStateList.valueOf(palette.primary)
    progressBar.progressBackgroundTintList = ColorStateList.valueOf(palette.borderLight)

    val buttonViews = listOf(sendButton, playPauseButton, openAppButton)
    buttonViews.forEach { button ->
      if (button.tag == "primary") {
        button.setBackground(rounded(dp(12), palette.primary, palette.primary, 0))
        button.setTextColor(palette.onPrimary)
      } else {
        button.setBackground(rounded(dp(12), palette.surfaceLight, palette.border, dp(1)))
        button.setTextColor(palette.text)
      }
    }
  }

  fun setReplyText(text: String) {
    replyView.text = text
    scrollView.post { scrollView.fullScroll(View.FOCUS_DOWN) }
  }

  fun updatePlayback(elapsedSec: Double, durationSec: Double, playing: Boolean) {
    val safeDuration = if (durationSec.isFinite() && durationSec > 0.0) durationSec else 0.0
    val safeElapsed = if (elapsedSec.isFinite()) {
      elapsedSec.coerceIn(0.0, if (safeDuration > 0.0) safeDuration else 0.0)
    } else {
      0.0
    }
    timerView.text = String.format(
      Locale.US,
      "%s / %s",
      formatTime(safeElapsed),
      formatTime(safeDuration),
    )
    playPauseButton.text = if (playing) "Pause" else "Play"
    val fraction = if (safeDuration > 0.0) (safeElapsed / safeDuration).coerceIn(0.0, 1.0) else 0.0
    progressBar.progress = (fraction * PROGRESS_MAX).toInt().coerceIn(0, PROGRESS_MAX)
  }

  private fun formatTime(seconds: Double): String {
    val total = floor(seconds.coerceAtLeast(0.0)).toInt()
    val minutes = total / 60
    val remainder = total % 60
    return String.format(Locale.US, "%d:%02d", minutes, remainder)
  }

  fun focusInput() {
    requestFocus()
    input.requestFocus()
    post {
      val imm = context.getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
      imm?.showSoftInput(input, InputMethodManager.SHOW_IMPLICIT)
    }
  }

  fun clearInputFocus() {
    input.clearFocus()
    val imm = context.getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
    imm?.hideSoftInputFromWindow(input.windowToken, 0)
  }

  companion object {
    private const val PROGRESS_MAX = 1000
  }
}
