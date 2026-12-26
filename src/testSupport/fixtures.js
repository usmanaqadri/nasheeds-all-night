export function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

export function response(body, status = 200, headers = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ "Content-Type": "application/json", ...headers }),
    json: async () => body,
    blob: async () => body,
  };
}

export function mockHttp() {
  const original = global.fetch;
  beforeEach(() => {
    global.fetch = jest.fn(async () => { throw new Error("Unexpected request"); });
  });
  afterEach(() => {
    localStorage.clear();
    global.fetch = original;
    jest.restoreAllMocks();
  });
}

export const tokenFor = (user) => `header.${btoa(JSON.stringify(user))}.signature`;
export const id = "686c5a482f8080cb76a15eef";
