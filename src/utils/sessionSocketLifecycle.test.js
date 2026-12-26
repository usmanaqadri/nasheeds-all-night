import {
    createSessionSocketLifecycle,
} from "./sessionSocketLifecycle";

function createSocket() {
    const listeners = new Map();
    const socket = {
        connected: false,
        volatile: { emit: jest.fn() },
        on: jest.fn((event, listener) => listeners.set(event, listener)),
        off: jest.fn((event) => listeners.delete(event)),
        connect: jest.fn(() => {
            socket.connected = true;
            listeners.get("connect")?.();
        }),
        disconnect: jest.fn(() => {
            socket.connected = false;
        }),
        emit(event, payload) {
            listeners.get(event)?.(payload);
        },
    };
    return socket;
}

function startLifecycle() {
    const socket = createSocket();
    const onSession = jest.fn();
    const lifecycle = createSessionSocketLifecycle({
        sessionId: "abc123",
        onSession,
        socketFactory: () => socket,
    });
    lifecycle.start();
    return { lifecycle, onSession, socket };
}

test("one session-joined event invokes onSession exactly once", () => {
    const { onSession, socket } = startLifecycle();
    const payload = { sessionId: "abc123", isActive: true };

    socket.emit("session-joined", payload);

    expect(onSession).toHaveBeenCalledTimes(1);
    expect(onSession).toHaveBeenCalledWith(payload);
});

test("repeated legitimate session events remain distinct updates", () => {
    const { onSession, socket } = startLifecycle();
    const joined = { sessionId: "abc123", isActive: true };
    const updated = { ...joined, currentSlideIndex: 2 };

    socket.emit("session-joined", joined);
    socket.emit("session-updated", updated);

    expect(onSession).toHaveBeenCalledTimes(2);
    expect(onSession.mock.calls).toEqual([[joined], [updated]]);
});

test("disposed sockets cannot invoke the session callback", () => {
    const { lifecycle, onSession, socket } = startLifecycle();
    const lateJoined = { sessionId: "abc123", isActive: true };

    lifecycle.dispose();
    socket.emit("session-joined", lateJoined);

    expect(onSession).not.toHaveBeenCalled();
});
