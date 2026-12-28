/** What `serve.ts` puts in the database and the tests then look for. */
export const sample = {
  pageName: "Acme status",
  setupCode: "an-e2e-setup-code",
  /** What lets a test run the engine, through the tick endpoint. */
  tickSecret: "an-e2e-tick-secret",
  admin: { email: "owner@example.test", password: "an-e2e-password-for-the-owner" },
  /** What the owner adds in the setup wizard. */
  firstMonitor: { url: "https://tienda.example.com", name: "Tienda" },
  firstChannel: "https://hooks.example.com/vigia",
  services: { up: "Shop", down: "API", degraded: "Blog" },
  /** A monitor the owner did not put on the page. */
  hidden: "Internal tools",
  /** A monitor that was given no name, and so is named after where it points. Not on the page either. */
  unnamed: "queue.corp.example:5672",
  /** Parts of where the monitors point and of what their checks said: never to be seen on the page. */
  private: ["corp.example", "ECONNREFUSED", "10.0.0.7"],
};
