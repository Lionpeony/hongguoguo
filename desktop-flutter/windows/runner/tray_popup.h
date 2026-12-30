#ifndef RUNNER_TRAY_POPUP_H_
#define RUNNER_TRAY_POPUP_H_

#include <windows.h>

#include <functional>
#include <string>

struct TrayPopupState {
  bool dark = true;
  bool hidden = false;
  bool pinned = false;
  std::wstring title;
  std::wstring subtitle;
};

// Lightweight native Win32 + GDI+ rounded card popup for Windows system tray.
// Zero extra Flutter engine overhead; auto-dismisses immediately on deactivate/Esc.
class TrayPopup {
 public:
  using ActionCallback = std::function<void(const std::string& action)>;

  TrayPopup();
  ~TrayPopup();

  TrayPopup(const TrayPopup&) = delete;
  TrayPopup& operator=(const TrayPopup&) = delete;

  void SetActionCallback(ActionCallback callback);
  void ShowAtCursor(const TrayPopupState& state);
  void Hide();
  bool IsVisible() const;

 private:
  static constexpr wchar_t kClassName[] = L"HongguoTrayPopupWindow";
  static constexpr int kLogicalWidth = 264;
  static constexpr int kLogicalHeight = 308;

  enum class HitZone {
    kNone = -1,
    kSettings = 0,
    kFeed = 1,
    kFav = 2,
    kHistory = 3,
    kTogglePin = 4,
    kToggleWindow = 5,
    kExit = 6,
  };

  bool EnsureCreated();
  void Paint(HDC target_dc);
  HitZone HitTest(int x, int y) const;
  int Scale(int logical) const;
  RECT ZoneRect(HitZone zone) const;

  static LRESULT CALLBACK WindowProc(HWND hwnd, UINT msg, WPARAM wparam,
                                     LPARAM lparam);
  LRESULT HandleMessage(UINT msg, WPARAM wparam, LPARAM lparam);

  HWND hwnd_ = nullptr;
  UINT dpi_ = 96;
  ULONG_PTR gdiplus_token_ = 0;
  TrayPopupState state_;
  HitZone hover_zone_ = HitZone::kNone;
  bool tracking_mouse_ = false;
  ActionCallback on_action_;
};

#endif  // RUNNER_TRAY_POPUP_H_
