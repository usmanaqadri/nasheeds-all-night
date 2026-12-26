import { useLayoutEffect, useState } from "react";
import { Slider, Tooltip } from "@mui/material";

function timestamp(ms) {
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export default function PerformanceTimeline({ audioRef, performance, seekToTime }) {
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);

  // Keep frequent playback updates local to the timeline.
  useLayoutEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    const sync = () => {
      setPosition(Math.round(audio.currentTime * 1000));
      setDuration(Number.isFinite(audio.duration) && audio.duration > 0
        ? Math.ceil(audio.duration * 1000)
        : performance.durationMs || 0);
    };
    const events = ["durationchange", "timeupdate", "seeking", "seeked", "ended"];
    sync();
    events.forEach(event => audio.addEventListener(event, sync));
    return () => events.forEach(event => audio.removeEventListener(event, sync));
  }, [audioRef, performance]);

  const seek = (ms) => {
    setPosition(ms);
    seekToTime(ms);
  };

  return (
    <div className="presentation-slider">
      {duration > 0 && (
        <div className="presentation-chapters" role="group" aria-label="Performance cues">
          {performance.cues.map(({ startMs }, index) => (
            startMs <= duration && (
              <Tooltip
                key={startMs}
                title={timestamp(startMs)}
                placement="top"
                arrow
                slotProps={{
                  tooltip: {
                    sx: { fontSize: "1.5rem", lineHeight: 1.4, px: 1.5, py: 0.75 },
                  },
                }}
              >
                <button
                  type="button"
                  className="presentation-chapter"
                  aria-label={`Cue ${index + 1} at ${timestamp(startMs)}`}
                  style={{ left: `${100 * startMs / duration}%` }}
                  onClick={() => seek(startMs)}
                />
              </Tooltip>
            )
          ))}
        </div>
      )}
      <Slider
        aria-label="Performance playback position"
        getAriaValueText={ms => `${timestamp(ms)} of ${timestamp(duration)}`}
        valueLabelFormat={timestamp}
        valueLabelDisplay="auto"
        disabled={!duration}
        min={0}
        max={duration || 1}
        value={Math.min(position, duration)}
        onChange={(_, ms) => seek(ms)}
        sx={{
          color: "#e4c878",
          display: "block",
          "& .MuiSlider-valueLabel": { fontSize: "1.5rem" },
        }}
      />
    </div>
  );
}
