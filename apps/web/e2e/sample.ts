/** What `serve.ts` puts in the database and the tests then look for. */
export const sample = {
  pageName: "Acme status",
  setupCode: "an-e2e-setup-code",
  admin: { email: "owner@example.test", password: "an-e2e-password-for-the-owner" },
  services: { up: "Shop", down: "API", degraded: "Blog" },
  /** A monitor the owner did not put on the page. */
  hidden: "Internal tools",
  /** A monitor that was given no name, and so is named after where it points. Not on the page either. */
  unnamed: "queue.corp.example:5672",
  /** Parts of where the monitors point and of what their checks said: never to be seen on the page. */
  private: ["corp.example", "ECONNREFUSED", "10.0.0.7"],
};
