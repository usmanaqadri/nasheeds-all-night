
export const getNasheedLineMap = (nasheed) => {
    const lineMap = new Map();

    for (const stanza of nasheed?.stanzas || []) {
        for (const line of stanza.lines || []) {
            lineMap.set(String(line._id), line);
        }
    }

    return lineMap;
};

export const resolvePerformanceCueLines = (cue, lineMap) => {
    const overrideMap = new Map(
        (cue.lineOverrides || []).map((override) => [
            String(override.lineId),
            override,
        ])
    );

    return (cue.lineIds || [])
        .map((lineId) => {
            const original = lineMap.get(String(lineId));

            if (!original) return null;

            const override = overrideMap.get(String(lineId));

            if (!override) return original;

            const resolved = { ...original };

            for (const field of ["arab", "rom", "eng"]) {
                if (typeof override[field] === "string") {
                    resolved[field] = override[field];
                }
            }

            return resolved;
        })
        .filter(Boolean);
};

export const getPerformanceSlides = (nasheed, performance) => {
    const lineMap = getNasheedLineMap(nasheed);
    const cues = performance?.cues || [];

    if (!cues.length) return [];

    const slides = cues.map((cue, index) => ({
        key: `performance-cue-${index}`,
        type: "performance",
        cueIndex: index,
        startMs: cue.startMs,
        lines: resolvePerformanceCueLines(cue, lineMap),
    }));

    slides.unshift({
        key: "performance-intro",
        type: "performance",
        cueIndex: -1,
        startMs: 0,
        lines: [],
    });

    return slides;
};
