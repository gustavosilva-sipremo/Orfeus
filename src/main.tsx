import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import { App } from "@/App"
import { armWheelScroll } from "@/lib/wheel"
import "@/styles/theme.css"

localStorage.removeItem("orfeus-theme")
document.documentElement.dataset.theme = "dark"
document.documentElement.classList.add("dark")
armWheelScroll()

if (navigator.userAgent.includes("Windows")) {
  document.documentElement.dataset.platform = "windows"
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
