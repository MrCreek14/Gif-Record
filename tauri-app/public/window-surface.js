{
  const surface = new URLSearchParams(window.location.search).get("window");
  if (surface === "selector" || surface === "controls" || surface === "frame") {
    document.documentElement.classList.add("window-transparent");
  }
}
