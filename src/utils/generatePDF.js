
import { apiRequest } from "./apiClient";
import unidecode from "unidecode";

export const generatePDF = async (
  resource,
  {
    sessionId,
    signal,
  } = {}
) => {
  if (!resource?._id) {
    throw new Error(
      "Save the nasheed or slideshow before exporting."
    );
  }

  const type =
    resource.type === "slideshow"
      ? "slideshow"
      : "nasheed";

  const blob = await apiRequest(
    "/nasheed/generate-pdf",
    {
      method: "POST",
      auth: "optional",
      responseType: "blob",
      signal,
      body: {
        type,
        id: resource._id,
        ...(sessionId ? { sessionId } : {}),
      },
    }
  );

  if (signal?.aborted) return;

  const url = URL.createObjectURL(blob);

  try {
    const link = document.createElement("a");

    link.href = url;

    link.download = `${unidecode(
      resource.engTitle ||
      resource.title ||
      type
    )}.pdf`;

    document.body.appendChild(link);

    try {
      link.click();
    } finally {
      link.remove();
    }
  } finally {
    URL.revokeObjectURL(url);
  }
};
