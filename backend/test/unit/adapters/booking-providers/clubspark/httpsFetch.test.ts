// The node:https transport behind ClubSparkApiClient's default fetchImpl (S12 D15). Every test injects a request
// function that sends to a node:http server on 127.0.0.1, so nothing here needs a certificate or the network; the
// guards fail any test that reaches https.request or globalThis.fetch (R13.1, R13.7).
import type http from "node:http";

import { createHttpsFetch } from "../../../../../src/adapters/booking-providers/clubspark/httpsFetch";
import { forbidLiveFetch } from "../better/betterFixtures";
import { forbidLiveHttps, replyWith, startLocalServer, type LocalServer } from "./clubsparkFixtures";

forbidLiveFetch();
forbidLiveHttps();

const URL_ON_CLUBSPARK: string =
  "https://clubspark.lta.org.uk/v0/VenueBooking/brockwellpark/GetVenueSessions" +
  "?resourceID=&startDate=2026-12-30&endDate=2026-12-30&roleId=";
const HEADERS: Record<string, string> = {
  Accept: "application/json",
  "User-Agent": "CourtPing/1.0 (+https://courtping.net)",
};

/** Starts a server for one test and closes it afterwards, whatever the test's outcome. */
async function withServer(
  handler: (request: http.IncomingMessage, response: http.ServerResponse) => void,
  run: (server: LocalServer) => Promise<void>,
): Promise<void> {
  const server: LocalServer = await startLocalServer(handler);
  try {
    await run(server);
  } finally {
    await server.close();
  }
}

describe("R5.1, R5.2 httpsFetch sends one GET with the given headers", () => {
  it("sends the URL's path and query, exactly the given headers, and no accept-encoding", async () => {
    await withServer(replyWith(200, "{}"), async (server: LocalServer) => {
      await createHttpsFetch(server.request)(URL_ON_CLUBSPARK, { method: "GET", headers: HEADERS });

      expect(server.received).toHaveLength(1);
      expect(server.received[0]?.method).toBe("GET");
      expect(server.received[0]?.path).toBe(new URL(URL_ON_CLUBSPARK).pathname + new URL(URL_ON_CLUBSPARK).search);
      const headers: http.IncomingHttpHeaders = server.received[0]?.headers ?? {};
      expect(headers["accept"]).toBe("application/json");
      expect(headers["user-agent"]).toBe("CourtPing/1.0 (+https://courtping.net)");
      // Node adds only Host and Connection; no accept-encoding, so the body arrives uncompressed.
      expect(Object.keys(headers).sort()).toEqual(["accept", "connection", "host", "user-agent"]);
    });
  });
});

describe("R6.1, R6.4 httpsFetch resolves to a standard Response", () => {
  it("gives the status, statusText, headers and the whole body, even when a character spans two chunks", async () => {
    // "£" is two bytes in UTF-8; splitting them across writes shows the bytes are joined before decoding.
    const pound: Buffer = Buffer.from("£", "utf8");
    const handler = (_request: http.IncomingMessage, response: http.ServerResponse): void => {
      response.writeHead(200, "OK", { "content-type": "application/json", "cf-ray": "abc-LHR" });
      response.write(Buffer.concat([Buffer.from('{"price":"'), pound.subarray(0, 1)]));
      setTimeout(() => response.end(Buffer.concat([pound.subarray(1), Buffer.from('11.60"}')])), 5);
    };
    await withServer(handler, async (server: LocalServer) => {
      const response: Response = await createHttpsFetch(server.request)(URL_ON_CLUBSPARK, { headers: HEADERS });

      expect(response).toBeInstanceOf(Response);
      expect(response.status).toBe(200);
      expect(response.ok).toBe(true);
      expect(response.statusText).toBe("OK");
      expect(response.headers.get("content-type")).toBe("application/json");
      expect(response.headers.get("cf-ray")).toBe("abc-LHR");
      expect(await response.json()).toEqual({ price: "£11.60" });
    });
  });

  it("resolves a 403 challenge page as a Response with ok false, its headers and its body", async () => {
    const page: string = "<!DOCTYPE html><html><head><title>Just a moment...</title></head></html>";
    const handler = replyWith(403, page, {
      "content-type": "text/html; charset=UTF-8",
      "cf-mitigated": "challenge",
      "cf-ray": "a724b22069bc3840-LHR",
    });
    await withServer(handler, async (server: LocalServer) => {
      const response: Response = await createHttpsFetch(server.request)(URL_ON_CLUBSPARK, { headers: HEADERS });

      expect(response.status).toBe(403);
      expect(response.ok).toBe(false);
      expect(response.headers.get("cf-mitigated")).toBe("challenge");
      expect(await response.text()).toBe(page);
    });
  });

  it.each([204, 304])("gives a null body for HTTP %i, which can't carry one", async (status: number) => {
    await withServer(replyWith(status, ""), async (server: LocalServer) => {
      const response: Response = await createHttpsFetch(server.request)(URL_ON_CLUBSPARK, { headers: HEADERS });

      expect(response.status).toBe(status);
      expect(response.body).toBeNull();
    });
  });
});

describe("R5.3, R6.5 httpsFetch rejects on a network error or an abort", () => {
  it("rejects when the connection is dropped before a response", async () => {
    const handler = (request: http.IncomingMessage): void => {
      request.socket.destroy();
    };
    await withServer(handler, async (server: LocalServer) => {
      await expect(createHttpsFetch(server.request)(URL_ON_CLUBSPARK, { headers: HEADERS })).rejects.toThrow();
    });
  });

  it("rejects when the signal aborts before the response arrives", async () => {
    let requestArrived: () => void = (): void => undefined;
    const arrived: Promise<void> = new Promise<void>((resolve: () => void) => {
      requestArrived = resolve;
    });
    // Never answers, so only the abort can settle the fetch.
    const handler = (): void => requestArrived();
    await withServer(handler, async (server: LocalServer) => {
      const controller: AbortController = new AbortController();
      const result: Promise<Response> = createHttpsFetch(server.request)(URL_ON_CLUBSPARK, {
        headers: HEADERS,
        signal: controller.signal,
      });
      await arrived;
      controller.abort(new Error("timed out"));

      await expect(result).rejects.toThrow();
    });
  });

  it("rejects when the signal aborts while the body is still arriving", async () => {
    let headWritten: () => void = (): void => undefined;
    const written: Promise<void> = new Promise<void>((resolve: () => void) => {
      headWritten = resolve;
    });
    // Sends the head and part of the body, then stalls.
    const handler = (_request: http.IncomingMessage, response: http.ServerResponse): void => {
      response.writeHead(200, { "content-type": "application/json" });
      response.write('{"Resources":[', () => headWritten());
    };
    await withServer(handler, async (server: LocalServer) => {
      const controller: AbortController = new AbortController();
      const result: Promise<Response> = createHttpsFetch(server.request)(URL_ON_CLUBSPARK, {
        headers: HEADERS,
        signal: controller.signal,
      });
      await written;
      controller.abort(new Error("timed out"));

      await expect(result).rejects.toThrow();
    });
  });

  it("rejects at once, without a request, for a signal that has already aborted", async () => {
    await withServer(replyWith(200, "{}"), async (server: LocalServer) => {
      const controller: AbortController = new AbortController();
      controller.abort(new Error("timed out"));

      await expect(
        createHttpsFetch(server.request)(URL_ON_CLUBSPARK, { headers: HEADERS, signal: controller.signal }),
      ).rejects.toThrow("timed out");
      expect(server.received).toHaveLength(0);
    });
  });
});
