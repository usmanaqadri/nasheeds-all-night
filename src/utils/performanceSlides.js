export const getNasheedLineMap = (nasheed) => {
    const lineMap = new Map();

    for (const stanza of nasheed?.stanzas || []) {
        for (const line of stanza.lines || []) {
            lineMap.set(String(line._id), line);
        }
    }

    return lineMap;
};

export const getPerformanceSlides = (
    nasheed,
    performance
) => {
    const lineMap = getNasheedLineMap(nasheed);
    const cues = performance?.cues || [];

    if (!cues.length) return [];

    const slides = cues.map((cue, index) => ({
        key: `performance-cue-${index}`,
        type: "performance",
        cueIndex: index,
        startMs: cue.startMs,
        lines: (cue.lineIds || [])
            .map((id) => lineMap.get(String(id)))
            .filter(Boolean),
    }));

    // Display an empty introductory slide until
    // the first recorded cue begins.
    if (cues[0].startMs > 0) {
        slides.unshift({
            key: "performance-intro",
            type: "performance",
            cueIndex: -1,
            startMs: 0,
            lines: [],
        });
    }

    return slides;
};