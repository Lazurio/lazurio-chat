import { icons as originals } from "lucide-react/dist/esm/lucide-react.js";

import * as drawings from "./drawings";

// Keep the full set in the lazy project picker. It validates saved icons by component identity.
export const icons: typeof originals = { ...originals, ...drawings };
