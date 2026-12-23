package com.bdfloating.floating

import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.text.Editable
import android.text.InputType
import android.text.SpannableString
import android.text.Spanned
import android.text.TextPaint
import android.text.TextWatcher
import android.text.method.LinkMovementMethod
import android.text.style.ClickableSpan
import android.util.TypedValue
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import android.widget.LinearLayout.LayoutParams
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
    fun onStopGenerating()
    fun onPlayPause()
    fun onNewChat()
    fun onCopyReply()
    fun onShareReply()
    fun onPasteClipboard()
    fun onVoiceToggle()
    fun onRememberLast()
    fun onCycleModel()
    fun onOpenApp()
    fun onOpenLink(url: String)
    fun onReadScreen()
    fun onScreenQuickAction(action: String)
    fun onToggleWebSearch()
    fun onScreenActionConfirmed()
    fun onScreenActionCancelled()
    fun onCollapse()
    fun onClose()
    /** True while the prompt field has text, so the pet shows attention. */
    fun onTypingChanged(typing: Boolean)
  }

  private val density = resources.displayMetrics.density
  private var palette: FloatingAssistantPalette = palette

  private val characterView: TextView
  private val characterStateView: TextView
  private val characterCaptionView: TextView
  private val titleView: TextView
  private val statusView: TextView
  private val scrollView: ScrollView
  private val replyView: TextView
  private val input: EditText
  private val sendButton: TextView
  private val playPauseButton: TextView
  private val timerView: TextView
  private val progressBar: ProgressBar
  private val openAppButton: TextView
  private val micButton: TextView
  private val modelButton: TextView
  private val webSearchButton: TextView
  private val confirmRow: LinearLayout
  private val confirmText: TextView
  private val chipButtons = ArrayList<TextView>()
  /**
   * Playback row, chips and progress bar. Always VISIBLE: the keyboard may
   * only resize the reply ScrollView, so these controls never blink.
   */
  private val bottomActionBar: LinearLayout

  private var generating = false
  private var listening = false
  private var statusIsError = false
  private var rawReplyText = ""
  private var characterState = FloatingAssistantAvatar.STATE_IDLE

  init {
    orientation = VERTICAL
    setPadding(dp(16), dp(14), dp(16), dp(14))
    elevation = dp(12).toFloat()

    // Header: neutral "BD" badge + title + status label, collapse + close.
    val header = LinearLayout(context).apply {
      orientation = HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
    }
    characterView = TextView(context).apply {
      text = BADGE
      gravity = Gravity.CENTER
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
      setTypeface(typeface, Typeface.BOLD)
      setTextColor(palette.onPrimary)
      contentDescription = "BD Assistant"
    }
    header.addView(
      characterView,
      LayoutParams(dp(48), dp(48)).apply { marginEnd = dp(12) },
    )

    val infoColumn = LinearLayout(context).apply {
      orientation = VERTICAL
    }
    val titleRow = LinearLayout(context).apply {
      orientation = HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
    }
    titleView = TextView(context).apply {
      text = TITLE
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 18f)
      setTypeface(typeface, Typeface.BOLD)
      setTextColor(palette.text)
      maxLines = 1
    }
    titleRow.addView(titleView, LayoutParams(0, LayoutParams.WRAP_CONTENT, 1f))
    // No × / – buttons: tap outside the card collapses it, and the red
    // drag-to-Stop target or the notification Stop button ends the session.
    infoColumn.addView(
      titleRow,
      LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT),
    )

    characterStateView = TextView(context).apply {
      text = FloatingAssistantAvatar.stateLabel(characterState)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
      setTypeface(typeface, Typeface.BOLD)
      setTextColor(palette.textSecondary)
    }
    infoColumn.addView(
      characterStateView,
      LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT),
    )

    characterCaptionView = TextView(context).apply {
      text = "Private on-device settings"
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
      setLineSpacing(dp(2).toFloat(), 1f)
      setTextColor(palette.textMuted)
      setPadding(0, dp(4), 0, 0)
    }
    infoColumn.addView(
      characterCaptionView,
      LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT),
    )
    header.addView(
      infoColumn,
      LayoutParams(0, LayoutParams.WRAP_CONTENT, 1f).apply { topMargin = dp(2) },
    )
    addView(header, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))

    // Transient status line (Copied, Listening, errors…).
    statusView = TextView(context).apply {
      text = ""
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
      setTextColor(palette.textSecondary)
      maxLines = 2
      visibility = View.GONE
      setPadding(0, dp(2), 0, 0)
    }
    addView(statusView, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))

    // Confirmation row shown before a sensitive screen action runs.
    confirmRow = LinearLayout(context).apply {
      orientation = HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      visibility = View.GONE
      setPadding(0, dp(6), 0, 0)
    }
    confirmText = TextView(context).apply {
      text = ""
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
      setTextColor(palette.text)
      maxLines = 2
    }
    confirmRow.addView(confirmText, LayoutParams(0, LayoutParams.WRAP_CONTENT, 1f))
    confirmRow.addView(
      makeTextButton("Confirm", isPrimary = true) { callbacks.onScreenActionConfirmed() },
      LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT).apply {
        marginStart = dp(8)
      },
    )
    confirmRow.addView(
      makeTextButton("Cancel", isPrimary = false) { callbacks.onScreenActionCancelled() },
      LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT).apply {
        marginStart = dp(6)
      },
    )
    addView(confirmRow, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))

    // Scrollable reply area with a fixed max height so the card stays compact.
    scrollView = ScrollView(context).apply {
      isFillViewport = false
      isVerticalScrollBarEnabled = true
    }
    replyView = TextView(context).apply {
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
      setLineSpacing(dp(3).toFloat(), 1f)
      setTextColor(palette.text)
      text = EMPTY_TEXT
    }
    scrollView.addView(
      replyView,
      FrameLayout.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT),
    )
    // A taller, readable chat viewport, clamped so the card always fits.
    val screenHeight = resources.displayMetrics.heightPixels
    val replyHeight = (screenHeight * 0.34f).toInt().coerceIn(dp(200), dp(360))
    addView(
      scrollView,
      LayoutParams(LayoutParams.MATCH_PARENT, replyHeight).apply { topMargin = dp(8) },
    )

    // Prompt input + Send/Stop.
    val inputRow = LinearLayout(context).apply {
      orientation = HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
    }
    input = EditText(context).apply {
      hint = "Ask BD Assistant anything…"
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
      addTextChangedListener(object : TextWatcher {
        override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
        override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {
          callbacks.onTypingChanged(!s.isNullOrEmpty())
        }
        override fun afterTextChanged(s: Editable?) {}
      })
    }
    inputRow.addView(input, LayoutParams(0, LayoutParams.WRAP_CONTENT, 1f))
    sendButton = makeTextButton("Send", isPrimary = true) { onSendOrStop() }
    inputRow.addView(
      sendButton,
      LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT).apply {
        marginStart = dp(8)
      },
    )
    addView(
      inputRow,
      LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT).apply {
        topMargin = dp(8)
      },
    )

    // Playback row: Play/Pause, m:ss timer, Open App.
    bottomActionBar = LinearLayout(context).apply {
      orientation = VERTICAL
      // Locked: never toggled on a layout or IME pass.
      visibility = View.VISIBLE
    }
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
      setTextColor(palette.textSecondary)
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
    bottomActionBar.addView(
      playbackRow,
      LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT).apply {
        topMargin = dp(8)
      },
    )

    // Action chips in a horizontal scroller.
    val chipScroll = HorizontalScrollView(context).apply {
      isHorizontalScrollBarEnabled = false
      isFillViewport = true
    }
    val chipRow = LinearLayout(context).apply {
      orientation = HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
    }
    fun addChip(button: TextView) {
      chipButtons.add(button)
      chipRow.addView(
        button,
        LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT).apply {
          marginEnd = dp(6)
        },
      )
    }
    addChip(makeChipButton("Summarize", "Summarize what is on screen") {
      callbacks.onScreenQuickAction("summarize")
    })
    addChip(makeChipButton("Reply", "Draft a reply to what is on screen") {
      callbacks.onScreenQuickAction("reply")
    })
    addChip(makeChipButton("Translate", "Translate the screen text to English") {
      callbacks.onScreenQuickAction("translate")
    })
    addChip(makeChipButton("Explain", "Explain what is on screen") {
      callbacks.onScreenQuickAction("explain")
    })
    addChip(makeChipButton("Read screen", "Read the current screen as text") { callbacks.onReadScreen() })
    addChip(makeChipButton("Copy", "Copy reply") { callbacks.onCopyReply() })
    addChip(makeChipButton("Share", "Share reply") { callbacks.onShareReply() })
    addChip(makeChipButton("Paste", "Use clipboard as question") { callbacks.onPasteClipboard() })
    webSearchButton = makeChipButton("Web: Auto", "Switch web search Off, Auto or On") {
      callbacks.onToggleWebSearch()
    }
    addChip(webSearchButton)
    addChip(makeChipButton("New", "New chat") { callbacks.onNewChat() })
    micButton = makeChipButton("Mic", "Voice input") { callbacks.onVoiceToggle() }
    addChip(micButton)
    addChip(makeChipButton("Pin note", "Pin this reply as a note") { callbacks.onRememberLast() })
    modelButton = makeChipButton("Model", "Switch model") { callbacks.onCycleModel() }
    addChip(modelButton)
    chipScroll.addView(
      chipRow,
      FrameLayout.LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT),
    )
    bottomActionBar.addView(
      chipScroll,
      LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT).apply {
        topMargin = dp(8)
      },
    )

    // Slim bottom progress bar.
    progressBar = ProgressBar(context, null, android.R.attr.progressBarStyleHorizontal).apply {
      max = PROGRESS_MAX
      isIndeterminate = false
      minimumHeight = dp(4)
    }
    bottomActionBar.addView(
      progressBar,
      LayoutParams(LayoutParams.MATCH_PARENT, dp(4)).apply { topMargin = dp(8) },
    )
    addView(
      bottomActionBar,
      LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT),
    )

    updateCharacterBadge()
    applyPalette(palette)
    updatePlayback(0.0, 0.0, false)
  }

  private fun dp(value: Int): Int =
    TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value.toFloat(), resources.displayMetrics).toInt()

  private fun rounded(radiusPx: Int, fillColor: Int, strokeColor: Int, strokeWidth: Int = 0): GradientDrawable =
    GradientDrawable().apply {
      shape = GradientDrawable.RECTANGLE
      cornerRadius = radiusPx.toFloat()
      setColor(fillColor)
      if (strokeWidth > 0) {
        setStroke(strokeWidth, strokeColor)
      }
    }

  private fun makeIconButton(label: String, description: String, onClick: () -> Unit): TextView =
    TextView(context).apply {
      text = label
      contentDescription = description
      gravity = Gravity.CENTER
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 20f)
      setTypeface(typeface, Typeface.BOLD)
      setTextColor(palette.textSecondary)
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
      setTextColor(palette.text)
      setPadding(dp(12), dp(8), dp(12), dp(8))
      minHeight = dp(40)
      isClickable = true
      isFocusable = true
      isAllCaps = false
      setOnClickListener { onClick() }
      tag = if (isPrimary) "primary" else "secondary"
    }

  private fun makeChipButton(label: String, description: String, onClick: () -> Unit): TextView =
    TextView(context).apply {
      text = label
      contentDescription = description
      gravity = Gravity.CENTER
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
      setTypeface(typeface, Typeface.BOLD)
      setTextColor(palette.text)
      setPadding(dp(10), dp(7), dp(10), dp(7))
      minHeight = dp(36)
      isClickable = true
      isFocusable = true
      isAllCaps = false
      setOnClickListener { onClick() }
    }

  private fun onSendOrStop() {
    if (generating) {
      callbacks.onStopGenerating()
    } else {
      submitPrompt()
    }
  }

  private fun submitPrompt() {
    val prompt = input.text?.toString()?.trim().orEmpty()
    if (prompt.isEmpty()) {
      return
    }
    input.setText("")
    callbacks.onSend(prompt)
  }

  private fun styleSendButton() {
    if (generating) {
      sendButton.text = "Stop"
      sendButton.contentDescription = "Stop generating"
      sendButton.setBackground(rounded(dp(12), palette.error, palette.error, 0))
    } else {
      sendButton.text = "Send"
      sendButton.contentDescription = "Send prompt"
      sendButton.setBackground(rounded(dp(12), palette.primary, palette.primary, 0))
    }
    sendButton.setTextColor(palette.onPrimary)
  }

  fun applyPalette(newPalette: FloatingAssistantPalette) {
    palette = newPalette
    setBackground(rounded(dp(18), palette.surface, palette.border, dp(1)))
    characterView.background = rounded(dp(24), palette.primary, palette.primary, 0)
    characterView.setTextColor(palette.onPrimary)
    titleView.setTextColor(palette.text)
    characterStateView.setTextColor(characterStateColor())
    characterCaptionView.setTextColor(palette.textMuted)
    statusView.setTextColor(if (statusIsError) palette.error else palette.textSecondary)
    confirmText.setTextColor(palette.text)
    replyView.setTextColor(palette.text)
    scrollView.setBackgroundColor(palette.surface)
    input.setTextColor(palette.text)
    input.setHintTextColor(palette.textMuted)
    input.setBackground(rounded(dp(12), palette.surfaceLight, palette.border, dp(1)))
    timerView.setTextColor(palette.textSecondary)
    progressBar.progressTintList = ColorStateList.valueOf(palette.primary)
    progressBar.progressBackgroundTintList = ColorStateList.valueOf(palette.borderLight)

    styleSendButton()
    val secondaryButtons = listOf(playPauseButton, openAppButton)
    secondaryButtons.forEach { button ->
      button.setBackground(rounded(dp(12), palette.surfaceLight, palette.border, dp(1)))
      button.setTextColor(palette.text)
    }
    chipButtons.forEach { chip ->
      chip.setBackground(rounded(dp(12), palette.surfaceLight, palette.border, dp(1)))
      chip.setTextColor(palette.text)
    }
    micButton.setTextColor(if (listening) palette.error else palette.text)
    if (rawReplyText.isNotEmpty()) {
      renderReplyText(rawReplyText)
    }
  }

  fun setReplyText(text: String) {
    rawReplyText = text
    renderReplyText(text)
  }

  /** Plain text with no raw `**`, `###` or backticks, plus link spans. */
  private fun renderReplyText(text: String) {
    val display = FloatingReplyFormat.toDisplay(text)
    val spannable = SpannableString(display)

    // Compact source chips `[1] example.com` stay tappable.
    FloatingReplyFormat.sourceChips(text).forEach { chip ->
      var from = display.indexOf(chip.label)
      while (from >= 0) {
        spannable.setSpan(
          linkSpan(chip.url),
          from,
          from + chip.label.length,
          Spanned.SPAN_EXCLUSIVE_EXCLUSIVE,
        )
        from = display.indexOf(chip.label, from + chip.label.length)
      }
    }

    // Any bare URL that is still visible in the text.
    for (match in URL_REGEX.findAll(display)) {
      val raw = match.value.trimEnd('.', ',', ')', ']', '}', ';', ':', '\'', '"')
      if (raw.isEmpty()) {
        continue
      }
      val start = match.range.first
      val end = start + raw.length
      val target = if (raw.startsWith("www.", ignoreCase = true)) "https://$raw" else raw
      spannable.setSpan(
        linkSpan(target),
        start,
        end,
        Spanned.SPAN_EXCLUSIVE_EXCLUSIVE,
      )
    }

    replyView.text = spannable
    replyView.movementMethod = LinkMovementMethod.getInstance()
    replyView.linksClickable = true
    replyView.highlightColor = Color.TRANSPARENT
    scrollToAnswerStart(display)
  }

  private fun linkSpan(url: String): ClickableSpan =
    object : ClickableSpan() {
      override fun onClick(widget: View) {
        callbacks.onOpenLink(url)
      }

      override fun updateDrawState(ds: TextPaint) {
        ds.color = palette.primary
        ds.isUnderlineText = true
      }
    }

  /** Keep the newest answer scrolled to its first line, not the last byte. */
  private fun scrollToAnswerStart(display: String) {
    scrollView.post {
      val layout = replyView.layout ?: return@post
      val marker = display.lastIndexOf("\n\nYou: ")
      if (marker < 0) {
        scrollView.scrollTo(0, 0)
        return@post
      }
      val line = display.substring(0, marker + 2).count { it == '\n' }
      scrollView.scrollTo(0, layout.getLineTop(line).coerceAtLeast(0))
    }
  }

  /** Shrink or restore the reply viewport, for example when the IME opens. */
  fun setReplyHeightPx(heightPx: Int) {
    val target = heightPx.coerceIn(dp(96), dp(360))
    val params = scrollView.layoutParams ?: return
    if (params.height == target) {
      return
    }
    params.height = target
    scrollView.layoutParams = params
    scrollView.requestLayout()
  }

  fun setStatus(text: String, isError: Boolean) {
    statusIsError = isError
    val clean = text.trim()
    if (clean.isEmpty()) {
      statusView.visibility = View.GONE
      statusView.text = ""
      return
    }
    statusView.text = clean
    statusView.setTextColor(if (isError) palette.error else palette.textSecondary)
    statusView.visibility = View.VISIBLE
  }

  fun setGenerating(value: Boolean) {
    generating = value
    styleSendButton()
  }

  fun setListening(value: Boolean) {
    listening = value
    micButton.text = if (value) "Stop mic" else "Mic"
    micButton.contentDescription = if (value) "Stop voice input" else "Voice input"
    micButton.setTextColor(if (value) palette.error else palette.text)
  }

  /** Show the web search mode on the chip: `Web: Off` / `Auto` / `On`. */
  fun setWebSearchMode(mode: String) {
    val clean = when (mode.lowercase()) {
      "on" -> "on"
      "off" -> "off"
      else -> "auto"
    }
    val label = when (clean) {
      "on" -> "On"
      "off" -> "Off"
      else -> "Auto"
    }
    webSearchButton.text = "Web: $label"
    webSearchButton.contentDescription =
      "Web search is $label. Tap to switch Off, Auto or On."
    val highlighted = clean != "off"
    webSearchButton.setBackground(
      rounded(
        dp(12),
        if (highlighted) palette.primary else palette.surfaceLight,
        if (highlighted) palette.primary else palette.border,
        if (highlighted) 0 else dp(1),
      ),
    )
    webSearchButton.setTextColor(if (highlighted) palette.onPrimary else palette.text)
  }

  fun setModelLabel(label: String) {
    val clean = label.trim().ifEmpty { "Model" }
    modelButton.text = if (clean.length > 18) "${clean.take(16)}…" else clean
    modelButton.contentDescription = "Switch model. Current: $clean"
  }

  /** Show the status label: Ready, Reading screen…, Thinking… or Speaking…. */
  fun setCharacterState(state: String?) {
    val next = FloatingAssistantAvatar.normalizeState(state)
    if (next == characterState) {
      return
    }
    characterState = next
    updateCharacterBadge()
    characterStateView.text = FloatingAssistantAvatar.stateLabel(next)
    characterStateView.setTextColor(characterStateColor())
    // One short bounce per change keeps it lively without constant animation.
    characterView.animate().cancel()
    characterView.scaleX = 0.94f
    characterView.scaleY = 0.94f
    characterView.animate().scaleX(1f).scaleY(1f).setDuration(180).start()
  }

  private fun characterStateColor(): Int = when (characterState) {
    FloatingAssistantAvatar.STATE_THINKING,
    FloatingAssistantAvatar.STATE_READING,
    FloatingAssistantAvatar.STATE_SEARCHING,
    -> palette.info
    FloatingAssistantAvatar.STATE_SPEAKING -> palette.success
    else -> palette.textSecondary
  }

  private fun updateCharacterBadge() {
    characterView.contentDescription =
      "BD Assistant, ${FloatingAssistantAvatar.stateLabel(characterState)}"
    titleView.text = TITLE
    characterView.text = BADGE
  }

  /** Show the confirmation prompt before a sensitive screen action runs. */
  fun requestConfirmation(message: String) {
    val clean = message.trim()
    if (clean.isEmpty()) {
      clearConfirmation()
      return
    }
    confirmText.text = clean
    confirmText.setTextColor(palette.text)
    confirmRow.visibility = View.VISIBLE
  }

  fun clearConfirmation() {
    confirmText.text = ""
    confirmRow.visibility = View.GONE
  }

  fun setInputText(text: String) {
    input.setText(text)
    input.setSelection(input.text?.length ?: 0)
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
    private const val TITLE = "BD Assistant"
    private const val BADGE = "BD"
    const val EMPTY_TEXT = "Ask BD Assistant anything. Tap Mic to talk, or type below."
    private val URL_REGEX = Regex("(?i)\\b(?:https?://|www\\.)[^\\s<>\"']+")
  }
}
