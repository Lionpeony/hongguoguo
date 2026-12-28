#ifndef RUNNER_FLUTTER_WINDOW_H_
#define RUNNER_FLUTTER_WINDOW_H_

#include <flutter/dart_project.h>
#include <flutter/flutter_view_controller.h>
#include <flutter/method_channel.h>
#include <flutter/standard_method_codec.h>

#include <memory>

#include "tray_popup.h"
#include "win32_window.h"

// A window that does nothing but host a Flutter view.
class FlutterWindow : public Win32Window {
 public:
  // Creates a new FlutterWindow hosting a Flutter view running |project|.
  explicit FlutterWindow(const flutter::DartProject& project);
  virtual ~FlutterWindow();

 protected:
  // Win32Window:
  bool OnCreate() override;
  void OnDestroy() override;
  LRESULT MessageHandler(HWND window, UINT const message, WPARAM const wparam,
                         LPARAM const lparam) noexcept override;

 private:
  // The project to run.
  flutter::DartProject project_;

  // The Flutter instance hosted by this window.
  std::unique_ptr<flutter::FlutterViewController> flutter_controller_;

  // Native Win32/GDI+ rounded card popup for system tray right-click.
  std::unique_ptr<flutter::MethodChannel<flutter::EncodableValue>> tray_channel_;
  std::unique_ptr<TrayPopup> tray_popup_;

  // System-wide global hotkey channel for Boss Key (toggle hide/restore even when hidden).
  std::unique_ptr<flutter::MethodChannel<flutter::EncodableValue>> boss_key_channel_;
  bool boss_key_registered_ = false;
  static constexpr int kBossKeyId = 0x4847;

  // Native stealth mode channel (auto-hide on cursor leave, reveal on return; session-only).
  std::unique_ptr<flutter::MethodChannel<flutter::EncodableValue>> stealth_channel_;
  bool stealth_on_ = false;
  bool stealth_hold_ = false;
  bool stealth_hidden_ = false;
  RECT stealth_rect_{};
  ULONGLONG stealth_out_since_ = 0;
  static constexpr UINT_PTR kStealthTimerId = 0x4848;
  static constexpr int kStealthMarginPx = 6;
  static constexpr ULONGLONG kStealthDelayMs = 150;
};

#endif  // RUNNER_FLUTTER_WINDOW_H_
