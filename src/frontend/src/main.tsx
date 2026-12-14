import { createRoot } from "react-dom/client";
import "@fontsource-variable/hanken-grotesk";
import App from "./App.tsx";
import "./index.css";
import { reportError } from "./lib/report-error";

createRoot(document.getElementById("root")!).render(<App />);

// Errors that never reach the ErrorBoundary (event handlers, timers, un-awaited promises).
// reportError filters out the expected ones (4xx, offline fetches, ResizeObserver noise).
window.addEventListener("error", (event) => {
  reportError(event.error ?? event.message);
});
window.addEventListener("unhandledrejection", (event) => {
  reportError(event.reason);
});
