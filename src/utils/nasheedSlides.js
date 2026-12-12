export function getNasheedSlides(nasheed) {
  if (!nasheed) return [];

  const stanzaMap = new Map(
    (nasheed.stanzas || []).map((stanza) => [String(stanza._id), stanza]),
  );

  const refrainMap = new Map(
    (nasheed.refrains || []).map((refrain) => [String(refrain._id), refrain]),
  );

  return (nasheed.sequence || []).map((item) => {
    if (item.type === "stanza") {
      const stanza = stanzaMap.get(String(item.stanzaId));

      if (!stanza) {
        throw new Error(`Missing stanza: ${item.stanzaId}`);
      }

      return {
        type: "stanza",
        stanzaId: String(stanza._id),
        lines: stanza.lines,
      };
    }

    if (item.type === "refrain") {
      const refrain = refrainMap.get(String(item.refrainId));

      if (!refrain) {
        throw new Error(`Missing refrain: ${item.refrainId}`);
      }

      const stanza = stanzaMap.get(String(refrain.stanzaId));

      if (!stanza) {
        throw new Error(`Missing stanza: ${refrain.stanzaId}`);
      }

      const selectedIds = new Set((refrain.lineIds || []).map(String));

      return {
        type: "refrain",
        name: refrain.name,
        refrainId: String(refrain._id),
        lines: selectedIds.size
          ? stanza.lines.filter((line) => selectedIds.has(String(line._id)))
          : stanza.lines,
      };
    }

    throw new Error(`Unknown sequence type: ${item.type}`);
  });
}
