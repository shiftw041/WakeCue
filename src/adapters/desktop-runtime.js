export function desktopInvoke(command, args = {}) {
  const invoke = globalThis.__TAURI__?.core?.invoke;
  if (typeof invoke !== "function") return Promise.reject(new Error("当前不是桌面运行环境"));
  return invoke(command, args);
}

export function isDesktopRuntime() {
  return typeof globalThis.__TAURI__?.core?.invoke === "function";
}

export function listenDesktop(event, handler) {
  const listen = globalThis.__TAURI__?.event?.listen;
  if (typeof listen !== "function") return Promise.resolve(() => {});
  return listen(event, (message) => handler(message.payload));
}
