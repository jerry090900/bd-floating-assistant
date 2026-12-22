package com.bdfloating.floating

import android.content.Context
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.util.TypedValue
import android.view.Gravity
import android.view.MotionEvent
import android.widget.LinearLayout
import android.widget.TextView

/**
 * Compact 2-row icon menu shown next to the bubble on a double tap:
 *
 * ```
 * Chat   Mode   Wander   Dance
 * Nap    Hide   Settings
 * ```
 *
 * Every cell is one big touch target with an emoji icon and a short label, so
 * the menu stays small and the old tall text list is gone.
 */
class OverlayQuickMenuView(
  context: Context,
  palette: FloatingAssistantPalette,
  private val callbacks: Callbacks,
) : LinearLayout(context) {

  interface Callbacks {
    fun onQuickChat()
    fun onQuickMode()
    fun onQuickWander()
    fun onQuickDance()
    fun onQuickNap()
    fun onQuickHide()
    fun onQuickSettings()
    fun onDismiss()
  }

  private var palette: FloatingAssistantPalette = palette
  private val actionButtons = ArrayList<Pair<TextView, Int>>()

  init {
    orientation = VERTICAL
    setPadding(dp(8), dp(8), dp(8), dp(8))
    elevation = dp(12).toFloat()
    setOnTouchListener { _, event ->
      if (event.actionMasked == MotionEvent.ACTION_OUTSIDE) {
        callbacks.onDismiss()
        true
      } else {
        false
      }
    }

    // Row 1: Chat, Mode, Wander, Dance.
    val first = iconRow(context, listOf(
      Cell("Chat", "💬", ROW_PRIMARY) { callbacks.onQuickChat() },
      Cell("Mode", "🎭", ROW_TEXT) { callbacks.onQuickMode() },
      Cell("Wander", "🚶", ROW_TEXT) { callbacks.onQuickWander() },
      Cell("Dance", "💃", ROW_TEXT) { callbacks.onQuickDance() },
    ))
    addView(first, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))
    // Row 2: Nap, Hide, Settings.
    val second = iconRow(context, listOf(
      Cell("Nap", "😴", ROW_TEXT) { callbacks.onQuickNap() },
      Cell("Hide", "👁", ROW_TEXT) { callbacks.onQuickHide() },
      Cell("Settings", "⚙", ROW_TEXT) { callbacks.onQuickSettings() },
    ))
    addView(
      second,
      LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT).apply {
        topMargin = dp(6)
      },
    )

    contentDescription = "Quick actions"
    applyPalette(palette)
  }

  private data class Cell(
    val label: String,
    val icon: String,
    val kind: Int,
    val onClick: () -> Unit,
  )

  private fun dp(value: Int): Int =
    TypedValue.applyDimension(
      TypedValue.COMPLEX_UNIT_DIP,
      value.toFloat(),
      resources.displayMetrics,
    ).toInt()

  private fun rounded(radiusPx: Int, fillColor: Int, strokeColor: Int): GradientDrawable =
    GradientDrawable().apply {
      shape = GradientDrawable.RECTANGLE
      cornerRadius = radiusPx.toFloat()
      setColor(fillColor)
      setStroke(dp(1), strokeColor)
    }

  private fun iconRow(context: Context, cells: List<Cell>): LinearLayout {
    val row = LinearLayout(context).apply {
      orientation = HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
    }
    cells.forEach { cell ->
      val button = makeIconCell(context, cell)
      actionButtons.add(button to cell.kind)
      row.addView(
        button,
        LayoutParams(0, LayoutParams.WRAP_CONTENT, 1f).apply { marginEnd = dp(4) },
      )
    }
    return row
  }

  private fun makeIconCell(context: Context, cell: Cell): TextView =
    TextView(context).apply {
      text = "${cell.icon}\n${cell.label}"
      contentDescription = cell.label
      gravity = Gravity.CENTER
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
      setTypeface(typeface, if (cell.kind == ROW_PRIMARY) Typeface.BOLD else Typeface.NORMAL)
      setLineSpacing(dp(2).toFloat(), 1f)
      setPadding(dp(6), dp(7), dp(6), dp(7))
      minHeight = dp(52)
      minWidth = dp(56)
      isClickable = true
      isFocusable = true
      setOnClickListener { cell.onClick.invoke() }
    }

  fun applyPalette(newPalette: FloatingAssistantPalette) {
    palette = newPalette
    setBackground(rounded(dp(16), palette.surface, palette.border))
    actionButtons.forEach { (cell, kind) ->
      cell.background = rounded(dp(12), palette.surfaceLight, palette.borderLight)
      cell.setTextColor(
        when (kind) {
          ROW_PRIMARY -> palette.primary
          ROW_ERROR -> palette.error
          else -> palette.text
        },
      )
    }
  }

  private companion object {
    const val ROW_TEXT = 0
    const val ROW_ERROR = 1
    const val ROW_PRIMARY = 2
  }
}
