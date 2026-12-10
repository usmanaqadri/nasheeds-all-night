import { baseURL } from "./constants";

const request = async (path, options = {}) => {
    const token = localStorage.getItem("token");

    const response = await fetch(
        `${baseURL}/performance${path}`,
        {
            ...options,
            headers: {
                "Content-Type": "application/json",
                ...(token
                    ? { Authorization: `Bearer ${token}` }
                    : {}),
                ...options.headers,
            },
        }
    );

    const result = await response.json();

    if (!response.ok) {
        const error = new Error(
            result.message || "Performance request failed"
        );

        error.status = response.status;
        throw error;
    }

    return result;
};

export const getPerformances = async (nasheedId) => {
    const result = await request(
        `?nasheedId=${encodeURIComponent(nasheedId)}`
    );

    return result.performances;
};

export const getMyPerformances = async (nasheedId) => {
    const result = await request(
        `/mine?nasheedId=${encodeURIComponent(nasheedId)}`
    );

    return result.performances;
};

export const getPerformance = async (id) => {
    const result = await request(`/${id}`);

    return result.foundPerformance;
};

export const createPerformance = (data) =>
    request("/create", {
        method: "POST",
        body: JSON.stringify(data),
    });

export const updatePerformance = (id, data) =>
    request(`/${id}`, {
        method: "PUT",
        body: JSON.stringify(data),
    });

export const deletePerformance = (id) =>
    request(`/${id}`, {
        method: "DELETE",
    });

export const getPerformanceAudioUrl = (key) =>
    `https://dhikrpedia.com/${key
        .split("/")
        .map(encodeURIComponent)
        .join("/")}`;