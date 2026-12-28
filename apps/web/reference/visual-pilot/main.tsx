import { createRoot } from "react-dom/client";

const root = createRoot(document.getElementById("root")!);
const params = new URLSearchParams(window.location.search);

if (params.get("view") === "groups") {
  void Promise.all([import("./group-preview/page"), import("./group-preview/preview.css")]).then(([{ GroupPreview }]) =>
    root.render(<GroupPreview empty={params.get("empty") === "1"} />),
  );
} else {
  void Promise.all([import("./pilot"), import("./pilot.css")]).then(([{ Pilot }]) => root.render(<Pilot />));
}
