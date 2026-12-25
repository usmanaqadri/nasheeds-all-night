import { io } from "socket.io-client";

import { socketPath, socketURL } from "./constants";

export const SOCKET_CONNECTION_TIMEOUT_MS = 10000;

export function createSessionSocket() {
  return io(socketURL, {
    path: socketPath,

    autoConnect: false,

    forceNew: true,
    multiplex: false,

    reconnection: false,

    timeout: SOCKET_CONNECTION_TIMEOUT_MS,

    transports: ["websocket", "polling"],
    tryAllTransports: true,
  });
}