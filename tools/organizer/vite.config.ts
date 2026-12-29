import { resolve } from "node:path"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

export default defineConfig({
	plugins: [react(), tailwindcss()],
	resolve: {
		alias: {
			"@": resolve(__dirname, "./src")
		}
	},
	build: {
		outDir: "dist",
		emptyOutDir: true
	},
	server: {
		port: 5180,
		proxy: {
			"/api": "http://localhost:4180",
			"/media": "http://localhost:4180",
			"/rewind-preview": "http://localhost:4180",
			"/rewind-assets": "http://localhost:4180",
			"/out": "http://localhost:4180"
		}
	}
})
