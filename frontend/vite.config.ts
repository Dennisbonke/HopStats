import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

function rejectUnmockedApi(): Plugin {
  return {
    name: "responsive-api-isolation",
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        if (!/^\/api(?:\/|\?|$)/.test(request.url ?? "")) {
          next();
          return;
        }

        response.statusCode = 501;
        response.setHeader("Content-Type", "application/json");
        response.end(
          JSON.stringify({
            detail: `Missing responsive test mock for ${request.method} ${request.url}`,
          }),
        );
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const responsive = mode === "responsive";
  return {
    plugins: [react(), ...(responsive ? [rejectUnmockedApi()] : [])],
    server: responsive ? {} : { proxy: { "/api": "http://127.0.0.1:8000" } },
  };
});
