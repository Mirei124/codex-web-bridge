import "@douyinfe/semi-ui/react19-adapter";
import React from "react";
import { createRoot } from "react-dom/client";
import { DashboardApp } from "./app";
import { WorkbenchDesignProvider } from "../workbench/components/design-provider";
import "../workbench/workbench.css";
import "../workbench/semi-theme.css";
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <WorkbenchDesignProvider>
      <DashboardApp />
    </WorkbenchDesignProvider>
  </React.StrictMode>,
);
