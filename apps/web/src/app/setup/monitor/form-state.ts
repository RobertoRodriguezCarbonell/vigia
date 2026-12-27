/** What the first-monitor form shows after an attempt. */
export type FirstMonitorState = {
  url: string;
  name: string;
  invalid: ("url" | "name")[];
  /** True when the monitor was valid but could not be saved. */
  notSaved: boolean;
};
