package com.bdfloating.floating

import android.graphics.Color

/**
 * Colors copied from BD-ai's theme tokens (src/floating/tokens.ts mirrors this).
 * Every native TextView gets an explicit color from this palette.
 */
data class FloatingAssistantPalette(
  val isDark: Boolean,
  val background: Int,
  val surface: Int,
  val surfaceLight: Int,
  val text: Int,
  val textSecondary: Int,
  val textMuted: Int,
  val border: Int,
  val borderLight: Int,
  val primary: Int,
  val primaryDark: Int,
  val onPrimary: Int,
  val error: Int,
  val success: Int,
  val warning: Int,
  val info: Int,
) {
  companion object {
    val DARK = FloatingAssistantPalette(
      isDark = true,
      background = Color.parseColor("#0A0A0A"),
      surface = Color.parseColor("#17171A"),
      surfaceLight = Color.parseColor("#222226"),
      text = Color.parseColor("#F2F2F5"),
      textSecondary = Color.parseColor("#C2C2CA"),
      textMuted = Color.parseColor("#8E8E96"),
      border = Color.parseColor("#2C2C33"),
      borderLight = Color.parseColor("#38383F"),
      primary = Color.parseColor("#7D93FF"),
      primaryDark = Color.parseColor("#4F6BFF"),
      onPrimary = Color.parseColor("#0A0A0A"),
      error = Color.parseColor("#FF6B61"),
      success = Color.parseColor("#57C98A"),
      warning = Color.parseColor("#F0B95C"),
      info = Color.parseColor("#6FB3FF"),
    )

    val LIGHT = FloatingAssistantPalette(
      isDark = false,
      background = Color.parseColor("#FFFFFF"),
      surface = Color.parseColor("#F7F7F8"),
      surfaceLight = Color.parseColor("#EDEDF0"),
      text = Color.parseColor("#0A0A0A"),
      textSecondary = Color.parseColor("#3C3C43"),
      textMuted = Color.parseColor("#6B6B70"),
      border = Color.parseColor("#DCDCE0"),
      borderLight = Color.parseColor("#EAEAEE"),
      primary = Color.parseColor("#445FEF"),
      primaryDark = Color.parseColor("#3450CC"),
      onPrimary = Color.parseColor("#FFFFFF"),
      error = Color.parseColor("#C0271D"),
      success = Color.parseColor("#137A46"),
      warning = Color.parseColor("#9A5B00"),
      info = Color.parseColor("#0B69C7"),
    )

    fun forMode(mode: String?): FloatingAssistantPalette =
      if (mode == "light") LIGHT else DARK
  }
}
