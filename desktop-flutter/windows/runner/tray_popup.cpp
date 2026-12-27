#include "tray_popup.h"

#include <dwmapi.h>
#include <objidl.h>
#include <gdiplus.h>

#include <algorithm>
#include <cmath>

namespace {

#ifndef DWMWA_WINDOW_CORNER_PREFERENCE
#define DWMWA_WINDOW_CORNER_PREFERENCE 33
#endif
#ifndef DWMWCP_ROUND
#define DWMWCP_ROUND 2
#endif
#ifndef DWMWA_USE_IMMERSIVE_DARK_MODE
#define DWMWA_USE_IMMERSIVE_DARK_MODE 20
#endif
#ifndef DWMWA_BORDER_COLOR
#define DWMWA_BORDER_COLOR 34
#endif

constexpr float kPi = 3.14159265f;

Gdiplus::Color MakeColor(BYTE a, BYTE r, BYTE g, BYTE b) {
  return Gdiplus::Color(a, r, g, b);
}

void AddRoundRect(Gdiplus::GraphicsPath& path, Gdiplus::RectF rect, float r) {
  float d = std::min({r * 2.0f, rect.Width, rect.Height});
  if (d <= 0.1f) {
    path.AddRectangle(rect);
    return;
  }
  path.AddArc(rect.X, rect.Y, d, d, 180.0f, 90.0f);
  path.AddArc(rect.X + rect.Width - d, rect.Y, d, d, 270.0f, 90.0f);
  path.AddArc(rect.X + rect.Width - d, rect.Y + rect.Height - d, d, d, 0.0f, 90.0f);
  path.AddArc(rect.X, rect.Y + rect.Height - d, d, d, 90.0f, 90.0f);
  path.CloseFigure();
}

void FillRoundRect(Gdiplus::Graphics& g, Gdiplus::RectF rect, float r,
                   const Gdiplus::Color& color) {
  Gdiplus::GraphicsPath path;
  AddRoundRect(path, rect, r);
  Gdiplus::SolidBrush brush(color);
  g.FillPath(&brush, &path);
}

void StrokeRoundRect(Gdiplus::Graphics& g, Gdiplus::RectF rect, float r,
                     const Gdiplus::Color& color, float width) {
  Gdiplus::GraphicsPath path;
  AddRoundRect(path, rect, r);
  Gdiplus::Pen pen(color, width);
  g.DrawPath(&pen, &path);
}

void DrawHongguoDots(Gdiplus::Graphics& g, float x, float y, float size) {
  // Exact 4-dot flat brand mark.
  float s = size / 22.0f;
  Gdiplus::SolidBrush main_dot(MakeColor(255, 216, 8, 18));
  Gdiplus::SolidBrush tip_dot(MakeColor(255, 229, 72, 77));
  auto circle = [&](float cx, float cy, float r, Gdiplus::SolidBrush& b) {
    g.FillEllipse(&b, x + (cx - r) * s, y + (cy - r) * s, r * 2 * s, r * 2 * s);
  };
  circle(5.0f, 5.0f, 2.3f, main_dot);
  circle(11.0f, 11.0f, 2.8f, main_dot);
  circle(5.0f, 17.0f, 2.3f, main_dot);
  circle(17.0f, 11.0f, 2.0f, tip_dot);
}

void DrawGearIcon(Gdiplus::Graphics& g, float cx, float cy, float s,
                  const Gdiplus::Color& color) {
  // Proper 8-tooth outlined cog (no "sun rays").
  constexpr int kTeeth = 8;
  constexpr int kPts = kTeeth * 4;
  Gdiplus::PointF pts[kPts];
  const float r_out = 6.3f * s;
  const float r_in = 4.6f * s;
  const float step = (2.0f * kPi) / static_cast<float>(kTeeth);
  for (int i = 0; i < kTeeth; ++i) {
    float base = static_cast<float>(i) * step - kPi * 0.5f;
    float a0 = base - step * 0.28f;
    float a1 = base - step * 0.16f;
    float a2 = base + step * 0.16f;
    float a3 = base + step * 0.28f;
    pts[i * 4 + 0] = {cx + std::cos(a0) * r_in, cy + std::sin(a0) * r_in};
    pts[i * 4 + 1] = {cx + std::cos(a1) * r_out, cy + std::sin(a1) * r_out};
    pts[i * 4 + 2] = {cx + std::cos(a2) * r_out, cy + std::sin(a2) * r_out};
    pts[i * 4 + 3] = {cx + std::cos(a3) * r_in, cy + std::sin(a3) * r_in};
  }
  Gdiplus::Pen pen(color, 1.28f * s);
  pen.SetLineJoin(Gdiplus::LineJoinRound);
  g.DrawPolygon(&pen, pts, kPts);
  g.DrawEllipse(&pen, cx - 2.15f * s, cy - 2.15f * s, 4.3f * s, 4.3f * s);
}

void DrawPlayOutlineIcon(Gdiplus::Graphics& g, float cx, float cy, float s,
                         const Gdiplus::Color& color) {
  Gdiplus::Pen pen(color, 1.35f * s);
  pen.SetLineJoin(Gdiplus::LineJoinRound);
  Gdiplus::PointF pts[3] = {
      {cx - 3.6f * s, cy - 4.7f * s},
      {cx + 4.4f * s, cy},
      {cx - 3.6f * s, cy + 4.7f * s},
  };
  g.DrawPolygon(&pen, pts, 3);
}

void DrawBookmarkIcon(Gdiplus::Graphics& g, float cx, float cy, float s,
                      const Gdiplus::Color& color) {
  Gdiplus::Pen pen(color, 1.35f * s);
  pen.SetLineJoin(Gdiplus::LineJoinRound);
  Gdiplus::PointF pts[5] = {
      {cx - 3.8f * s, cy - 4.9f * s},
      {cx + 3.8f * s, cy - 4.9f * s},
      {cx + 3.8f * s, cy + 4.9f * s},
      {cx, cy + 2.0f * s},
      {cx - 3.8f * s, cy + 4.9f * s},
  };
  g.DrawPolygon(&pen, pts, 5);
}

void DrawHistoryIcon(Gdiplus::Graphics& g, float cx, float cy, float s,
                     const Gdiplus::Color& color) {
  Gdiplus::Pen pen(color, 1.35f * s);
  pen.SetStartCap(Gdiplus::LineCapRound);
  pen.SetEndCap(Gdiplus::LineCapRound);
  g.DrawEllipse(&pen, cx - 4.9f * s, cy - 4.9f * s, 9.8f * s, 9.8f * s);
  g.DrawLine(&pen, cx, cy - 2.3f * s, cx, cy + 0.3f * s);
  g.DrawLine(&pen, cx, cy + 0.3f * s, cx + 2.2f * s, cy + 1.6f * s);
}

void DrawPinIcon(Gdiplus::Graphics& g, float cx, float cy, float s,
                 const Gdiplus::Color& color) {
  Gdiplus::Pen pen(color, 1.3f * s);
  pen.SetStartCap(Gdiplus::LineCapRound);
  pen.SetLineJoin(Gdiplus::LineJoinRound);
  g.DrawLine(&pen, cx - 3.3f * s, cy - 4.6f * s, cx + 3.3f * s, cy - 4.6f * s);
  g.DrawLine(&pen, cx - 2.2f * s, cy - 4.6f * s, cx - 3.1f * s, cy + 0.7f * s);
  g.DrawLine(&pen, cx + 2.2f * s, cy - 4.6f * s, cx + 3.1f * s, cy + 0.7f * s);
  g.DrawLine(&pen, cx - 4.4f * s, cy + 0.7f * s, cx + 4.4f * s, cy + 0.7f * s);
  g.DrawLine(&pen, cx, cy + 0.7f * s, cx, cy + 5.0f * s);
}

void DrawWindowOpenIcon(Gdiplus::Graphics& g, float cx, float cy, float s,
                        const Gdiplus::Color& color) {
  Gdiplus::Pen pen(color, 1.3f * s);
  pen.SetStartCap(Gdiplus::LineCapRound);
  pen.SetEndCap(Gdiplus::LineCapRound);
  pen.SetLineJoin(Gdiplus::LineJoinRound);
  g.DrawRectangle(&pen, cx - 4.9f * s, cy - 3.9f * s, 9.8f * s, 7.8f * s);
  g.DrawLine(&pen, cx - 4.9f * s, cy - 1.1f * s, cx + 4.9f * s, cy - 1.1f * s);
}

void DrawPowerIcon(Gdiplus::Graphics& g, float cx, float cy, float s,
                   const Gdiplus::Color& color) {
  Gdiplus::Pen pen(color, 1.35f * s);
  pen.SetStartCap(Gdiplus::LineCapRound);
  g.DrawArc(&pen, cx - 4.4f * s, cy - 4.0f * s, 8.8f * s, 8.8f * s, -55.0f, 290.0f);
  g.DrawLine(&pen, cx, cy - 5.3f * s, cx, cy - 0.6f * s);
}

}  // namespace

TrayPopup::TrayPopup() {
  Gdiplus::GdiplusStartupInput input;
  Gdiplus::GdiplusStartup(&gdiplus_token_, &input, nullptr);
}

TrayPopup::~TrayPopup() {
  if (hwnd_ != nullptr) {
    ::DestroyWindow(hwnd_);
    hwnd_ = nullptr;
  }
  if (gdiplus_token_ != 0) {
    Gdiplus::GdiplusShutdown(gdiplus_token_);
    gdiplus_token_ = 0;
  }
}

void TrayPopup::SetActionCallback(ActionCallback callback) {
  on_action_ = std::move(callback);
}

int TrayPopup::Scale(int logical) const {
  return ::MulDiv(logical, static_cast<int>(dpi_), 96);
}

bool TrayPopup::EnsureCreated() {
  if (hwnd_ != nullptr) return true;

  HINSTANCE hinst = ::GetModuleHandleW(nullptr);
  WNDCLASSEXW wc = {};
  wc.cbSize = sizeof(wc);
  wc.style = CS_HREDRAW | CS_VREDRAW;
  wc.lpfnWndProc = TrayPopup::WindowProc;
  wc.hInstance = hinst;
  wc.hCursor = ::LoadCursorW(nullptr, IDC_ARROW);
  wc.lpszClassName = kClassName;
  ::RegisterClassExW(&wc);

  hwnd_ = ::CreateWindowExW(
      WS_EX_TOOLWINDOW | WS_EX_TOPMOST,
      kClassName,
      L"HongguoTrayPopup",
      WS_POPUP,
      0, 0,
      Scale(kLogicalWidth),
      Scale(kLogicalHeight),
      nullptr,
      nullptr,
      hinst,
      this);

  if (hwnd_ == nullptr) return false;

  const DWORD corner_pref = DWMWCP_ROUND;
  ::DwmSetWindowAttribute(hwnd_, DWMWA_WINDOW_CORNER_PREFERENCE,
                          &corner_pref, sizeof(corner_pref));
  return true;
}

void TrayPopup::ShowAtCursor(const TrayPopupState& state) {
  state_ = state;
  if (!EnsureCreated()) return;

  POINT cursor = {};
  ::GetCursorPos(&cursor);
  HMONITOR mon = ::MonitorFromPoint(cursor, MONITOR_DEFAULTTONEAREST);
  MONITORINFO mi = {};
  mi.cbSize = sizeof(mi);
  ::GetMonitorInfoW(mon, &mi);

  UINT dpi_x = 96;
  typedef UINT(WINAPI * GetDpiForWindowFn)(HWND);
  if (auto fn = reinterpret_cast<GetDpiForWindowFn>(
          ::GetProcAddress(::GetModuleHandleW(L"user32.dll"), "GetDpiForWindow"))) {
    dpi_x = fn(hwnd_);
    if (dpi_x < 96) dpi_x = 96;
  }
  dpi_ = dpi_x;

  const BOOL dark_attr = state_.dark ? TRUE : FALSE;
  ::DwmSetWindowAttribute(hwnd_, DWMWA_USE_IMMERSIVE_DARK_MODE,
                          &dark_attr, sizeof(dark_attr));
  const COLORREF border_color = state_.dark ? RGB(44, 44, 52) : RGB(226, 226, 234);
  ::DwmSetWindowAttribute(hwnd_, DWMWA_BORDER_COLOR,
                          &border_color, sizeof(border_color));

  int w = Scale(kLogicalWidth);
  int h = Scale(kLogicalHeight);
  int margin = Scale(10);

  int x = cursor.x - w / 2;
  int y = cursor.y - h - Scale(10);
  if (x + w > mi.rcWork.right - margin) x = mi.rcWork.right - margin - w;
  if (x < mi.rcWork.left + margin) x = mi.rcWork.left + margin;
  if (y + h > mi.rcWork.bottom - margin) y = mi.rcWork.bottom - margin - h;
  if (y < mi.rcWork.top + margin) y = mi.rcWork.top + margin;

  hover_zone_ = HitZone::kNone;
  ::SetWindowPos(hwnd_, HWND_TOPMOST, x, y, w, h, SWP_SHOWWINDOW);
  ::SetForegroundWindow(hwnd_);
  ::SetActiveWindow(hwnd_);
  ::SetFocus(hwnd_);
  ::InvalidateRect(hwnd_, nullptr, FALSE);
}

void TrayPopup::Hide() {
  if (hwnd_ != nullptr && ::IsWindowVisible(hwnd_)) {
    ::ShowWindow(hwnd_, SW_HIDE);
  }
  hover_zone_ = HitZone::kNone;
}

bool TrayPopup::IsVisible() const {
  return hwnd_ != nullptr && ::IsWindowVisible(hwnd_);
}

RECT TrayPopup::ZoneRect(HitZone zone) const {
  auto r = [&](int left, int top, int right, int bottom) {
    return RECT{Scale(left), Scale(top), Scale(right), Scale(bottom)};
  };
  switch (zone) {
    case HitZone::kSettings:
      return r(kLogicalWidth - 40, 15, kLogicalWidth - 10, 45);
    case HitZone::kFeed:
      return r(8, 60, kLogicalWidth - 8, 98);
    case HitZone::kFav:
      return r(8, 99, kLogicalWidth - 8, 137);
    case HitZone::kHistory:
      return r(8, 138, kLogicalWidth - 8, 176);
    case HitZone::kTogglePin:
      return r(8, 185, kLogicalWidth - 8, 221);
    case HitZone::kToggleWindow:
      return r(8, 227, 156, 253);
    case HitZone::kExit:
      return r(166, 227, kLogicalWidth - 8, 253);
    default:
      return RECT{0, 0, 0, 0};
  }
}

TrayPopup::HitZone TrayPopup::HitTest(int x, int y) const {
  POINT pt = {x, y};
  const HitZone zones[] = {
      HitZone::kSettings,
      HitZone::kFeed,
      HitZone::kFav,
      HitZone::kHistory,
      HitZone::kTogglePin,
      HitZone::kToggleWindow,
      HitZone::kExit,
  };
  for (HitZone z : zones) {
    RECT rc = ZoneRect(z);
    if (::PtInRect(&rc, pt)) return z;
  }
  return HitZone::kNone;
}

void TrayPopup::Paint(HDC target_dc) {
  int w = Scale(kLogicalWidth);
  int h = Scale(kLogicalHeight);
  float s = static_cast<float>(dpi_) / 96.0f;

  HDC mem_dc = ::CreateCompatibleDC(target_dc);
  HBITMAP bmp = ::CreateCompatibleBitmap(target_dc, w, h);
  HGDIOBJ old_bmp = ::SelectObject(mem_dc, bmp);

  Gdiplus::Graphics g(mem_dc);
  g.SetSmoothingMode(Gdiplus::SmoothingModeAntiAlias);
  g.SetTextRenderingHint(Gdiplus::TextRenderingHintAntiAliasGridFit);

  const bool dark = state_.dark;
  const auto bg = dark ? MakeColor(255, 20, 20, 24) : MakeColor(255, 252, 252, 253);
  const auto row_hover = dark ? MakeColor(255, 34, 34, 41) : MakeColor(255, 241, 242, 246);
  const auto divider = dark ? MakeColor(255, 36, 36, 44) : MakeColor(255, 234, 235, 240);
  const auto text_primary = dark ? MakeColor(255, 240, 240, 244) : MakeColor(255, 24, 24, 28);
  const auto text_secondary = dark ? MakeColor(255, 160, 160, 170) : MakeColor(255, 102, 102, 114);
  const auto text_muted = dark ? MakeColor(255, 116, 116, 128) : MakeColor(255, 148, 148, 158);
  const auto accent = MakeColor(255, 216, 8, 18);
  const auto exit_hover_bg = dark ? MakeColor(255, 58, 22, 26) : MakeColor(255, 253, 236, 237);
  const auto exit_hover_fg = dark ? MakeColor(255, 255, 112, 120) : MakeColor(255, 196, 30, 39);

  Gdiplus::SolidBrush bg_brush(bg);
  g.FillRectangle(&bg_brush, 0, 0, w, h);

  Gdiplus::FontFamily family(L"Microsoft YaHei UI");
  Gdiplus::Font font_title(&family, 13.5f * s, Gdiplus::FontStyleBold, Gdiplus::UnitPixel);
  Gdiplus::Font font_sub(&family, 11.0f * s, Gdiplus::FontStyleRegular, Gdiplus::UnitPixel);
  Gdiplus::Font font_row(&family, 12.6f * s, Gdiplus::FontStyleRegular, Gdiplus::UnitPixel);
  Gdiplus::Font font_kbd(&family, 10.2f * s, Gdiplus::FontStyleRegular, Gdiplus::UnitPixel);
  Gdiplus::Font font_footer(&family, 12.0f * s, Gdiplus::FontStyleRegular, Gdiplus::UnitPixel);

  Gdiplus::StringFormat sf_left;
  sf_left.SetAlignment(Gdiplus::StringAlignmentNear);
  sf_left.SetLineAlignment(Gdiplus::StringAlignmentCenter);
  sf_left.SetTrimming(Gdiplus::StringTrimmingEllipsisCharacter);
  sf_left.SetFormatFlags(Gdiplus::StringFormatFlagsNoWrap);

  Gdiplus::StringFormat sf_right;
  sf_right.SetAlignment(Gdiplus::StringAlignmentFar);
  sf_right.SetLineAlignment(Gdiplus::StringAlignmentCenter);
  sf_right.SetFormatFlags(Gdiplus::StringFormatFlagsNoWrap);

  Gdiplus::SolidBrush primary_brush(text_primary);
  Gdiplus::SolidBrush secondary_brush(text_secondary);
  Gdiplus::SolidBrush muted_brush(text_muted);

  // Compact header: brand mark + title + live status + crisp 8-tooth gear
  DrawHongguoDots(g, 16.0f * s, 19.0f * s, 18.5f * s);
  std::wstring title = state_.title.empty() ? L"\u7EA2\u679C\u77ED\u5267" : state_.title;
  g.DrawString(title.c_str(), -1, &font_title,
               Gdiplus::RectF(41.0f * s, 12.0f * s, 174.0f * s, 19.0f * s),
               &sf_left, &primary_brush);

  std::wstring subtitle = state_.subtitle.empty() ? L"\u5DF2\u5C31\u7EEA" : state_.subtitle;
  g.DrawString(subtitle.c_str(), -1, &font_sub,
               Gdiplus::RectF(41.0f * s, 31.0f * s, 178.0f * s, 16.0f * s),
               &sf_left, &muted_brush);

  RECT gear_rc = ZoneRect(HitZone::kSettings);
  if (hover_zone_ == HitZone::kSettings) {
    FillRoundRect(g,
                  Gdiplus::RectF(static_cast<float>(gear_rc.left),
                                 static_cast<float>(gear_rc.top),
                                 static_cast<float>(gear_rc.right - gear_rc.left),
                                 static_cast<float>(gear_rc.bottom - gear_rc.top)),
                  7.0f * s, row_hover);
  }
  DrawGearIcon(g,
               static_cast<float>(gear_rc.left + gear_rc.right) * 0.5f,
               static_cast<float>(gear_rc.top + gear_rc.bottom) * 0.5f,
               s, hover_zone_ == HitZone::kSettings ? text_primary : text_secondary);

  Gdiplus::Pen div_pen(divider, 1.0f);
  g.DrawLine(&div_pen, 14.0f * s, 54.0f * s, (kLogicalWidth - 14) * s, 54.0f * s);

  // Compact single-line menu rows with crisp 1px icons + right-aligned shortcut hints
  struct RowDef {
    HitZone zone;
    const wchar_t* label;
    const wchar_t* shortcut;
    int icon_kind;
  };
  const RowDef rows[] = {
      {HitZone::kFeed, L"\u63A8\u8350\u6D41", L"Ctrl+1", 0},
      {HitZone::kFav, L"\u6211\u7684\u6536\u85CF", L"Ctrl+6", 1},
      {HitZone::kHistory, L"\u89C2\u770B\u5386\u53F2", L"Ctrl+7", 2},
  };

  for (const auto& row : rows) {
    RECT rc = ZoneRect(row.zone);
    Gdiplus::RectF rf(static_cast<float>(rc.left), static_cast<float>(rc.top),
                      static_cast<float>(rc.right - rc.left),
                      static_cast<float>(rc.bottom - rc.top));
    bool hovered = (hover_zone_ == row.zone);
    if (hovered) {
      FillRoundRect(g, rf, 8.0f * s, row_hover);
    }

    float icx = rf.X + 18.0f * s;
    float icy = rf.Y + rf.Height * 0.5f;
    auto icon_color = hovered
        ? (row.icon_kind == 0 ? accent : text_primary)
        : (row.icon_kind == 0 ? accent : text_secondary);
    if (row.icon_kind == 0) {
      DrawPlayOutlineIcon(g, icx + 0.5f * s, icy, s, icon_color);
    } else if (row.icon_kind == 1) {
      DrawBookmarkIcon(g, icx, icy, s, icon_color);
    } else {
      DrawHistoryIcon(g, icx, icy, s, icon_color);
    }

    g.DrawString(row.label, -1, &font_row,
                 Gdiplus::RectF(rf.X + 36.0f * s, rf.Y, 130.0f * s, rf.Height),
                 &sf_left, &primary_brush);
    g.DrawString(row.shortcut, -1, &font_kbd,
                 Gdiplus::RectF(rf.X + rf.Width - 62.0f * s, rf.Y, 50.0f * s, rf.Height),
                 &sf_right, hovered ? &secondary_brush : &muted_brush);
  }

  g.DrawLine(&div_pen, 14.0f * s, 181.0f * s, (kLogicalWidth - 14) * s, 181.0f * s);

  // Compact pin toggle row with refined 32x18 pill switch
  RECT pin_rc = ZoneRect(HitZone::kTogglePin);
  Gdiplus::RectF pin_rf(static_cast<float>(pin_rc.left), static_cast<float>(pin_rc.top),
                        static_cast<float>(pin_rc.right - pin_rc.left),
                        static_cast<float>(pin_rc.bottom - pin_rc.top));
  if (hover_zone_ == HitZone::kTogglePin) {
    FillRoundRect(g, pin_rf, 8.0f * s, row_hover);
  }
  DrawPinIcon(g, pin_rf.X + 18.0f * s, pin_rf.Y + pin_rf.Height * 0.5f, s,
              state_.pinned ? accent : text_secondary);
  g.DrawString(L"\u7A97\u53E3\u7F6E\u9876", -1, &font_row,
               Gdiplus::RectF(pin_rf.X + 36.0f * s, pin_rf.Y, 120.0f * s, pin_rf.Height),
               &sf_left, &primary_brush);

  Gdiplus::RectF sw_rc(pin_rf.X + pin_rf.Width - 42.0f * s,
                       pin_rf.Y + (pin_rf.Height - 18.0f * s) * 0.5f,
                       32.0f * s, 18.0f * s);
  FillRoundRect(g, sw_rc, 9.0f * s,
                state_.pinned ? accent : (dark ? MakeColor(255, 58, 58, 68) : MakeColor(255, 212, 215, 222)));
  float knob_d = 12.0f * s;
  float knob_x = state_.pinned ? (sw_rc.X + sw_rc.Width - knob_d - 3.0f * s) : (sw_rc.X + 3.0f * s);
  Gdiplus::SolidBrush knob_brush(MakeColor(255, 255, 255, 255));
  g.FillEllipse(&knob_brush, knob_x, sw_rc.Y + 3.0f * s, knob_d, knob_d);

  // Subtle footer bar with balanced vertical rule
  g.DrawLine(&div_pen, 14.0f * s, 224.0f * s, (kLogicalWidth - 14) * s, 224.0f * s);
  g.DrawLine(&div_pen, 161.0f * s, 233.0f * s, 161.0f * s, 247.0f * s);

  RECT win_rc = ZoneRect(HitZone::kToggleWindow);
  Gdiplus::RectF win_rf(static_cast<float>(win_rc.left), static_cast<float>(win_rc.top),
                        static_cast<float>(win_rc.right - win_rc.left),
                        static_cast<float>(win_rc.bottom - win_rc.top));
  if (hover_zone_ == HitZone::kToggleWindow) {
    FillRoundRect(g, win_rf, 7.0f * s, row_hover);
  }
  DrawWindowOpenIcon(g, win_rf.X + 16.0f * s, win_rf.Y + win_rf.Height * 0.5f, s,
                     hover_zone_ == HitZone::kToggleWindow ? text_primary : text_secondary);
  const wchar_t* win_label = state_.hidden
      ? L"\u6253\u5F00\u4E3B\u7A97\u53E3"
      : L"\u9690\u85CF\u5230\u6258\u76D8";
  g.DrawString(win_label, -1, &font_footer,
               Gdiplus::RectF(win_rf.X + 30.0f * s, win_rf.Y, 114.0f * s, win_rf.Height),
               &sf_left, &primary_brush);

  RECT exit_rc = ZoneRect(HitZone::kExit);
  Gdiplus::RectF exit_rf(static_cast<float>(exit_rc.left), static_cast<float>(exit_rc.top),
                         static_cast<float>(exit_rc.right - exit_rc.left),
                         static_cast<float>(exit_rc.bottom - exit_rc.top));
  bool exit_hover = (hover_zone_ == HitZone::kExit);
  if (exit_hover) {
    FillRoundRect(g, exit_rf, 7.0f * s, exit_hover_bg);
  }
  auto exit_fg = exit_hover ? exit_hover_fg : text_secondary;
  DrawPowerIcon(g, exit_rf.X + 18.0f * s, exit_rf.Y + exit_rf.Height * 0.5f, s, exit_fg);
  Gdiplus::SolidBrush exit_brush(exit_hover ? exit_hover_fg : text_primary);
  g.DrawString(L"\u9000\u51FA", -1, &font_footer,
               Gdiplus::RectF(exit_rf.X + 32.0f * s, exit_rf.Y, 50.0f * s, exit_rf.Height),
               &sf_left, &exit_brush);

  // Subtle single-pixel hairline edge (elevation handled natively by Win11 DWM shadow)
  StrokeRoundRect(g, Gdiplus::RectF(0.5f, 0.5f, w - 1.0f, h - 1.0f), 8.0f * s,
                  dark ? MakeColor(48, 255, 255, 255) : MakeColor(32, 0, 0, 0), 1.0f);

  ::BitBlt(target_dc, 0, 0, w, h, mem_dc, 0, 0, SRCCOPY);
  ::SelectObject(mem_dc, old_bmp);
  ::DeleteObject(bmp);
  ::DeleteDC(mem_dc);
}

LRESULT CALLBACK TrayPopup::WindowProc(HWND hwnd, UINT msg, WPARAM wparam,
                                       LPARAM lparam) {
  TrayPopup* self = nullptr;
  if (msg == WM_NCCREATE) {
    auto* cs = reinterpret_cast<CREATESTRUCTW*>(lparam);
    self = reinterpret_cast<TrayPopup*>(cs->lpCreateParams);
    ::SetWindowLongPtrW(hwnd, GWLP_USERDATA, reinterpret_cast<LONG_PTR>(self));
    self->hwnd_ = hwnd;
  } else {
    self = reinterpret_cast<TrayPopup*>(::GetWindowLongPtrW(hwnd, GWLP_USERDATA));
  }

  if (self != nullptr) {
    return self->HandleMessage(msg, wparam, lparam);
  }
  return ::DefWindowProcW(hwnd, msg, wparam, lparam);
}

LRESULT TrayPopup::HandleMessage(UINT msg, WPARAM wparam, LPARAM lparam) {
  switch (msg) {
    case WM_PAINT: {
      PAINTSTRUCT ps = {};
      HDC dc = ::BeginPaint(hwnd_, &ps);
      Paint(dc);
      ::EndPaint(hwnd_, &ps);
      return 0;
    }
    case WM_ERASEBKGND:
      return 1;
    case WM_ACTIVATE:
      if (LOWORD(wparam) == WA_INACTIVE) {
        Hide();
      }
      return 0;
    case WM_KEYDOWN:
      if (wparam == VK_ESCAPE) {
        Hide();
        return 0;
      }
      break;
    case WM_MOUSEMOVE: {
      if (!tracking_mouse_) {
        TRACKMOUSEEVENT tme = {};
        tme.cbSize = sizeof(tme);
        tme.dwFlags = TME_LEAVE;
        tme.hwndTrack = hwnd_;
        ::TrackMouseEvent(&tme);
        tracking_mouse_ = true;
      }
      HitZone next = HitTest(static_cast<short>(LOWORD(lparam)),
                             static_cast<short>(HIWORD(lparam)));
      if (next != hover_zone_) {
        hover_zone_ = next;
        ::InvalidateRect(hwnd_, nullptr, FALSE);
      }
      ::SetCursor(::LoadCursorW(nullptr, next == HitZone::kNone ? IDC_ARROW : IDC_HAND));
      return 0;
    }
    case WM_MOUSELEAVE:
      tracking_mouse_ = false;
      if (hover_zone_ != HitZone::kNone) {
        hover_zone_ = HitZone::kNone;
        ::InvalidateRect(hwnd_, nullptr, FALSE);
      }
      return 0;
    case WM_LBUTTONUP: {
      HitZone zone = HitTest(static_cast<short>(LOWORD(lparam)),
                             static_cast<short>(HIWORD(lparam)));
      if (zone == HitZone::kNone) return 0;

      std::string action;
      switch (zone) {
        case HitZone::kSettings:
          action = "settings";
          break;
        case HitZone::kFeed:
          action = "tab_feed";
          break;
        case HitZone::kFav:
          action = "tab_fav";
          break;
        case HitZone::kHistory:
          action = "tab_history";
          break;
        case HitZone::kTogglePin:
          state_.pinned = !state_.pinned;
          ::InvalidateRect(hwnd_, nullptr, FALSE);
          if (on_action_) on_action_("toggle_pin");
          return 0;
        case HitZone::kToggleWindow:
          action = state_.hidden ? "show" : "hide";
          break;
        case HitZone::kExit:
          action = "exit";
          break;
        default:
          break;
      }
      Hide();
      if (!action.empty() && on_action_) {
        on_action_(action);
      }
      return 0;
    }
    case WM_CLOSE:
      Hide();
      return 0;
  }
  return ::DefWindowProcW(hwnd_, msg, wparam, lparam);
}
