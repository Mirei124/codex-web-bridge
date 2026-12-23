import React from "react";
import { createRoot } from "react-dom/client";
import { connectDesktopBridge } from "./desktop-bridge";
import { Workbench } from "./Workbench";
import { WorkbenchDesignProvider } from "./components/design-provider";
import "../../tailwind.css";
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <WorkbenchDesignProvider>
      <Workbench bridge={window.workbench ? connectDesktopBridge(window.workbench) : undefined} />
    </WorkbenchDesignProvider>
  </React.StrictMode>,
);
