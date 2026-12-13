import { createCanvasProxy } from "@/lib/proxy";

export const proxy = createCanvasProxy({
  appId: "ye-notes",
  publicRoutes: ["/api/notes/shared/", "/shared/", "/embed/timeline/", "/embed/widget/"],
});

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icons).*)"],
};
