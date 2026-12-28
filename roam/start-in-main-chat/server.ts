// Opens the installed app in the main agent's chat. The app always launches at "/" (the manifest's start_url), which is
// Home; this swaps the address before Roam reads it.

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { PageHeadScripts } from "@earendil-works/pi-roam/v1/server";

const MAIN_SESSION = "01a2b929-4b2c-70b9-84ca-2abc264b30d2";

// Only a launch: performance.navigation.type is 0 for one, not for a reload or back and forward. It is deprecated, but
// unlike its replacement every browser has it set while the head runs.
const SCRIPT = `(() => {
	const installed = navigator.standalone === true || matchMedia("(display-mode: standalone)").matches;
	const launch = performance.navigation.type === 0 && location.href === location.origin + "/";
	if (installed && launch) history.replaceState(null, "", "/at/w/${MAIN_SESSION}?app=pi.coding.app");
})();`;

export default defineFacet((_host, self) => {
	self.contribute(PageHeadScripts, { source: SCRIPT, when: "always" });
});
