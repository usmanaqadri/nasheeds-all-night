import { Box, Card, Chip, Typography } from "@mui/material";

export const nasheedCardHoverSx = {
  boxShadow: "0 4px 20px rgba(0, 0, 0, 0.1)",
  transition:
    "background-color 0.3s ease, transform 0.2s ease, box-shadow 0.2s ease",
  "&:hover": {
    backgroundColor: "#bacaf5",
    boxShadow: "0 6px 24px rgba(0, 0, 0, 0.2)",
    transform: "scale(1.02)",
  },
};

function NasheedBoard({
  nasheeds,
  onClick,
  disabled = false,
}) {
  const nasheedDivs = nasheeds.map((nasheed, index) => (
    <Card
      key={nasheed._id || nasheed.id || `${nasheed.engTitle}-${index}`}
      variant="outlined"
      role="button"
      aria-disabled={disabled}
      tabIndex={disabled ? -1 : 0}
      onClick={(event) => {
        if (disabled) return;

        onClick(index)(event);
      }}
      onKeyDown={(event) => {
        if (event.key !== "Enter" && event.key !== " ") {
          return;
        }

        event.preventDefault();

        if (disabled || event.repeat) return;

        onClick(index)(event);
      }}
      sx={{
        ...(disabled
          ? {
            boxShadow: nasheedCardHoverSx.boxShadow,
            opacity: 0.65,
          }
          : nasheedCardHoverSx),
        backgroundColor: "rgba(255, 251, 246, 0.8)",
        padding: nasheed.tags?.length ? "20px 40px 8px" : "20px 40px",
        borderRadius: "16px",
        cursor: disabled ? "not-allowed" : "pointer",
        "&:focus-visible": {
          outline: "2px solid #151d6e",
          outlineOffset: "3px",
        },
        margin: "10px",
        display: "grid",
        gridRow: "span 3",
        gridTemplateRows: "subgrid",
      }}
    >
      <Typography
        sx={{
          fontSize: "1.6rem",
          color: "#151d6e",
        }}
      >
        {nasheed.engTitle}
      </Typography>
      <Typography
        lang={nasheed.language?.includes("ur") && !nasheed.language.includes("ar") ? "ur" : undefined}
        sx={{
          fontFamily: "'Noto Nastaliq Urdu', serif",
          direction: "rtl",
          fontSize: "1.5rem",
          padding: "5px 0",
          lineHeight: "2.5",
        }}
        variant="h6"
      >
        {nasheed.type === "slideshow"
          ? nasheed.subtitle || nasheed.arabTitle || ""
          : nasheed.arabTitle || nasheed.subtitle || ""}
      </Typography>
      {nasheed.tags?.length > 0 && (
        <Box
          component="ul"
          aria-label="Tags"
          sx={{
            display: "flex",
            flexWrap: "wrap",
            justifyContent: "flex-end",
            gap: 0.5,
            listStyle: "none",
            m: 0,
            alignSelf: "end",
            mx: "-32px",
            p: 0,
            pt: 0.5,
          }}
        >
          {Array.from(new Set(nasheed.tags), (tag) => (
            <Chip
              key={tag}
              component="li"
              size="small"
              label={tag}
              sx={{
                backgroundColor: "#e6ecfa",
                color: "#151d6e",
                fontSize: "1.2rem",
                height: "auto",
                minHeight: 24,
                "& .MuiChip-label": { whiteSpace: "normal", overflowWrap: "anywhere" },
              }}
            />
          ))}
        </Box>
      )}
    </Card>
  ));

  return (
    <div>
      <div className="nasheedBoard">{nasheedDivs}</div>
    </div>
  );
}

export default NasheedBoard;
