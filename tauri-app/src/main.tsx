import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import Selector from "./Selector";
import Controls from "./Controls";
import RecordingFrame from "./components/RecordingFrame";
import "./styles.css";

const params = new URLSearchParams(window.location.search);
const surface = params.get("window");

// 全局禁用浏览器默认右键菜单
window.addEventListener("contextmenu", (event) => event.preventDefault());
if (params.has("ui-check") && "__TAURI_INTERNALS__" in window) {
  void import("./uiCheck").then(({ runUiCheck }) => runUiCheck());
}

// 透明窗口
if (surface === "selector" || surface === "controls" || surface === "frame") {
  document.documentElement.classList.add("window-transparent");
}

const container = document.getElementById("root");
if (!container) {
  throw new Error("缺少 #root 挂载点");
}

const root = createRoot(container);

if (surface === "selector") {
  root.render(
    <StrictMode>
      <Selector />
    </StrictMode>,
  );
} else if (surface === "controls") {
  root.render(
    <StrictMode>
      <Controls />
    </StrictMode>,
  );
} else if (surface === "frame") {
  root.render(
    <StrictMode>
      <RecordingFrame />
    </StrictMode>,
  );
} else {
  root.render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
