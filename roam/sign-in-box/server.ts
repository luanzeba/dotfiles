// Adds a box for a sign-in link to the signed-out page. An iPhone's home-screen app has its own storage, so signing in
// Safari doesn't sign it in, and it has no address bar: without this there's no way to open a link inside it.

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { PageHeadScripts } from "@earendil-works/pi-roam/v1/server";

// Only the path and token of the pasted link are used, on this Pi's own address, so a link made for another host name
// of the Pi (`pi-roam login` prints a localhost one) works, and no link leads away.
const SCRIPT = `(() => {
	const show = () => {
		const form = document.createElement("form");
		form.style.cssText = "position:fixed;left:50%;bottom:max(24px,env(safe-area-inset-bottom));transform:translateX(-50%);width:min(420px,calc(100vw - 32px));display:flex;flex-direction:column;gap:8px;font:16px system-ui";
		const input = document.createElement("input");
		input.placeholder = "Paste a sign-in link";
		input.setAttribute("aria-label", "Sign-in link");
		input.autocomplete = "off";
		input.autocapitalize = "off";
		input.style.cssText = "font:inherit;padding:12px;border:1px solid #888;border-radius:10px;background:transparent;color:inherit";
		const button = document.createElement("button");
		button.textContent = "Sign in";
		button.style.cssText = "font:inherit;font-weight:600;padding:12px;border:0;border-radius:10px;background:#2f6feb;color:#fff";
		const problem = document.createElement("div");
		problem.setAttribute("role", "alert");
		form.append(input, button, problem);
		form.addEventListener("submit", (event) => {
			event.preventDefault();
			const link = input.value.match(/\\/_pi-roam\\/sign-in\\/(?:owner|link)\\/#[^\\s]+/);
			if (link) location.assign(link[0]);
			else problem.textContent = "That isn't a Pi Roam sign-in link.";
		});
		document.body.append(form);
	};
	if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", show, { once: true });
	else show();
})();`;

export default defineFacet((_host, self) => {
	self.contribute(PageHeadScripts, { source: SCRIPT, when: "signedOut" });
});
