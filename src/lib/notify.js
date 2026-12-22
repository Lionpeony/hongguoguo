import { toast } from 'sonner';

// 统一基于 Sonner 的轻量通知封装（暖黑金主题由 main.jsx 的 <Toaster /> 统一配置）。
export function notifyInfo(message, options) {
  if (!message) return;
  toast(message, options);
}

export function notifySuccess(message, options) {
  if (!message) return;
  toast.success(message, options);
}

export function notifyError(message, options) {
  if (!message) return;
  toast.error(message, options);
}
