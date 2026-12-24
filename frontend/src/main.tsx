import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App.tsx";

import { installDiagnostics, reportError } from "./lib/diagnostics";

installDiagnostics();
createRoot(document.getElementById("root")!, {
  onCaughtError: (error) => reportError("render", error),
  onUncaughtError: (error) => reportError("render", error),
  onRecoverableError: (error) => reportError("render", error),
}).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
