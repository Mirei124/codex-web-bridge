const status = document.getElementById("status");
const show = (state) => {
  status.textContent = state.status === "ready" ? "本机服务已连接" : (state.message ?? "正在连接本机服务…");
};
window.workbench.onState(show);
window.workbench.state().then(show);
document.getElementById("refresh").addEventListener("click", () => {
  window.workbench
    .snapshot()
    .then(() => {
      status.textContent = "本机服务已连接";
    })
    .catch((error) => {
      status.textContent = error.message;
    });
});
document.getElementById("quit").addEventListener("click", () => {
  void window.workbench.requestQuit();
});
