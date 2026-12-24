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
    fun onShowModels()
    fun onModelSelected(id: String, label: String)
    fun onCollapse()
    fun onClose()
    /** True while the prompt field holds text, so the assistant shows attention. */
    fun onTypingChanged(typing: Boolean)
  }

  private val density = resources.displayMetrics.density
  private var palette: FloatingAssistantPalette = palette
  private var assistantName: String = TITLE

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
  private val webSearchButton: TextView
  private val modelHeaderView: TextView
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
  private var webSearchMode = "auto"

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

    // The active model name sits in the header and opens the model list.
    modelHeaderView = TextView(context).apply {
      text = MODEL_HEADER_FALLBACK
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
      setTypeface(typeface, Typeface.BOLD)
      setTextColor(palette.primary)
      maxLines = 1
      isClickable = true
      isFocusable = true
      setPadding(dp(8), dp(6), dp(8), dp(6))
      contentDescription = "Active model. Tap to see every model."
      setOnClickListener { callbacks.onShowModels() }
    }
    infoColumn.addView(
      modelHeaderView,
      LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT).apply {
        topMargin = dp(4)
      },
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
    sendButton = makePill("Send", "Send prompt") { onSendOrStop() }
    stylePill(sendButton, palette.primary)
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
    playPauseButton = makePill("Play", "Play the last reply") { callbacks.onPlayPause() }
    stylePill(playPauseButton)
    playbackRow.addView(
      playPauseButton,
      LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT),
    )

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
    openAppButton = makePill("App", "Open the app") { callbacks.onOpenApp() }
    stylePill(openAppButton)
    playbackRow.addView(
      openAppButton,
      LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT),
    )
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
    fun addChip(pill: TextView) {
      chipButtons.add(pill)
      chipRow.addView(
        pill,
        LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT).apply {
          marginEnd = dp(6)
        },
      )
    }
    addChip(makePill("Read screen", "Read the current screen as text") {
      callbacks.onReadScreen()
    }.also { stylePill(it) })
    addChip(makePill("Summarize", "Summarize what is on screen") {
      callbacks.onScreenQuickAction("summarize")
    }.also { stylePill(it) })
    addChip(makePill("Reply", "Draft a reply to what is on screen") {
      callbacks.onScreenQuickAction("reply")
    }.also { stylePill(it) })
    addChip(makePill("Translate", "Translate the screen text to English") {
      callbacks.onScreenQuickAction("translate")
    }.also { stylePill(it) })
    addChip(makePill("Explain", "Explain what is on screen") {
      callbacks.onScreenQuickAction("explain")
    }.also { stylePill(it) })
    webSearchButton = makePill(
      "Web: Auto",
      "Web search is Auto. Tap to switch Off, Auto or On.",
    ) { callbacks.onToggleWebSearch() }
    addChip(webSearchButton.also { stylePill(it) })
    addChip(makePill("Copy", "Copy reply") { callbacks.onCopyReply() }.also { stylePill(it) })
    addChip(makePill("Share", "Share reply") { callbacks.onShareReply() }.also { stylePill(it) })
    addChip(makePill("Paste", "Use clipboard as question") {
      callbacks.onPasteClipboard()
    }.also { stylePill(it) })
    addChip(makePill("Pin", "Pin this reply as a note") {
      callbacks.onRememberLast()
    }.also { stylePill(it) })
    addChip(makePill("New", "New chat") { callbacks.onNewChat() }.also { stylePill(it) })
    micButton = makePill("Mic", "Voice input") { callbacks.onVoiceToggle() }
    addChip(micButton.also { stylePill(it) })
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

  /**
   * A small text pill. Plain words read better than the old geometric icons,
   * and they never clip: the label decides the width.
   */
  private fun makePill(
    label: String,
    description: String,
    onClick: () -> Unit,
  ): TextView =
    TextView(context).apply {
      text = label
      gravity = Gravity.CENTER
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
      setTypeface(typeface, Typeface.BOLD)
      setTextColor(palette.text)
      isAllCaps = false
      maxLines = 1
      minHeight = dp(36)
      minWidth = dp(44)
      setPadding(dp(12), dp(7), dp(12), dp(7))
      isClickable = true
      isFocusable = true
      contentDescription = description
      setOnClickListener { onClick() }
    }

  /** Neutral pill, or a filled one when [accent] is a real color. */
  private fun stylePill(view: TextView, accent: Int = 0) {
    val filled = accent != 0
    view.setTextColor(if (filled) palette.onPrimary else palette.text)
    view.setBackground(
      rounded(
        dp(18),
        if (filled) accent else palette.surfaceLight,
        if (filled) accent else palette.border,
        1,
      ),
    )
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
      stylePill(sendButton, palette.error)
    } else {
      sendButton.text = "Send"
      sendButton.contentDescription = "Send prompt"
      stylePill(sendButton, palette.primary)
    }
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
    stylePill(playPauseButton)
    stylePill(openAppButton)
    chipButtons.forEach { chip -> stylePill(chip) }
    modelHeaderView.setTextColor(palette.primary)
    modelHeaderView.setBackground(rounded(dp(14), palette.surfaceLight, palette.border, 1))
    setListening(listening)
    setWebSearchMode(webSearchMode)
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
    micButton.text = if (value) "Stop voice" else "Mic"
    micButton.contentDescription = if (value) "Stop voice input" else "Voice input"
    stylePill(micButton, if (value) palette.error else 0)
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
    webSearchMode = clean
    webSearchButton.text = "Web: $label"
    webSearchButton.contentDescription =
      "Web search is $label. Tap to switch Off, Auto or On."
    stylePill(webSearchButton, if (clean == "off") 0 else palette.primary)
  }

  /**
   * Header label: `<Active Model Name> ↓`, like a desktop picker. The service
   * opens its own small dropdown window under this label.
   */
  fun setModelLabel(label: String) {
    val clean = label.trim().ifEmpty { "Model" }
    val shown = if (clean.length > 26) "${clean.take(24)}…" else clean
    modelHeaderView.text = "$shown ↓"
    modelHeaderView.contentDescription = "Current model $clean. Tap to see every model."
  }

  /** Screen y of the model label bottom, to place the dropdown window. */
  fun modelHeaderAnchorY(): Int {
    val location = IntArray(2)
    modelHeaderView.getLocationOnScreen(location)
    return location[1] + modelHeaderView.height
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
    titleView.text = assistantName
    characterView.text = BADGE
  }

  /** Header title: the active assistant name ("Rem" by default). */
  fun setAssistantName(name: String) {
    val clean = name.trim()
    if (clean.isEmpty() || clean == assistantName) {
      return
    }
    assistantName = clean
    titleView.text = clean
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
    playPauseButton.contentDescription =
      if (playing) "Pause the reply" else "Play the last reply"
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
    const val MODEL_HEADER_FALLBACK = "Model ↓"
    const val EMPTY_TEXT = "Ask BD Assistant anything. Tap Mic to talk, or type below."
    private val URL_REGEX = Regex("(?i)\\b(?:https?://|www\\.)[^\\s<>\"']+")
  }
}
