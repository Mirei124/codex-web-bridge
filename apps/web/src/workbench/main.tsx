import React from "react";
import { createRoot } from "react-dom/client";
import { connectDesktopBridge } from "./desktop-bridge";
import { Workbench } from "./Workbench";
import "./workbench.css";
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <Workbench bridge={window.workbench ? connectDesktopBridge(window.workbench) : undefined} />
  </React.StrictMode>,
);
