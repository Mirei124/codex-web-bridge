import "@douyinfe/semi-ui/react19-adapter";
import "@testing-library/jest-dom/vitest";
import { beforeEach } from "vitest";
// Each test starts in a fresh document location, as a real isolated browser page would.
beforeEach(() => window.history.replaceState(null, "", "/"));
