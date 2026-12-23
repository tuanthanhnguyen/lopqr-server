import { createRoot } from "react-dom/client";
import Portal from "../components/attendance/portal";
import "../app/globals.css";
createRoot(document.getElementById("root")!).render(<Portal/>);
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  });
}
