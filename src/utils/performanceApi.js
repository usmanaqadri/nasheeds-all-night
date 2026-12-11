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


export const initiatePerformanceUpload = (data) =>
    request("/upload/initiate", {
        method: "POST",
        body: JSON.stringify(data),
    });

export const completePerformanceUpload = (id) =>
    request(`/${id}/upload/complete`, {
        method: "POST",
    });

export const uploadPerformanceAudio = (
    uploadUrl,
    uploadHeaders,
    file,
    onProgress
) =>
    new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();

        xhr.open("PUT", uploadUrl);

        Object.entries(uploadHeaders).forEach(
            ([key, value]) => {
                xhr.setRequestHeader(key, value);
            }
        );

        xhr.upload.onprogress = (event) => {
            if (event.lengthComputable) {
                const percentage = Math.round(
                    (event.loaded / event.total) * 100
                );

                onProgress?.(percentage);
            }
        };

        xhr.onload = () => {
            if (xhr.status >= 200 && xhr.status < 300) {
                resolve();
            } else {
                const error = new Error(
                    `Audio upload failed (${xhr.status})`
                );

                error.status = xhr.status;
                reject(error);
            }
        };

        xhr.onerror = () => {
            reject(
                new Error(
                    "Unable to upload audio. Check your network connection."
                )
            );
        };

        xhr.onabort = () => {
            reject(new Error("Audio upload cancelled"));
        };

        xhr.send(file);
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