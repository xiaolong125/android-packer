import React from "react";
import ReactDOM from "react-dom/client";
import "./index.css";
import App from "./App";

const savedTheme = localStorage.getItem("android-packer-theme");
document.documentElement.dataset.theme = savedTheme === "light" ? "light" : "dark";

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
