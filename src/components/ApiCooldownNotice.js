import React from "react";

import {
    Alert,
    AlertTitle,
    Box,
} from "@mui/material";

import {
    getCooldownFeedback,
} from "../utils/cooldownFeedback";

export default function ApiCooldownNotice({
    cooldown,
    compact = false,
    sx,
}) {
    const feedback = getCooldownFeedback(
        cooldown,
        { compact }
    );

    if (!feedback) {
        return null;
    }

    return (
        <Alert
            severity={feedback.severity}
            variant="outlined"
            role="group"
            aria-label="Request cooldown"
            sx={sx}
        >
            <Box
                component="span"
                role="status"
                sx={{
                    position: "absolute",
                    width: "1px",
                    height: "1px",
                    padding: 0,
                    margin: "-1px",
                    overflow: "hidden",
                    clip: "rect(0, 0, 0, 0)",
                    whiteSpace: "nowrap",
                    border: 0,
                }}
            >
                Too many requests. Please wait
                before trying again.
            </Box>

            {feedback.title && (
                <AlertTitle>
                    {feedback.title}
                </AlertTitle>
            )}

            <Box
                component="span"
                aria-live="off"
            >
                {feedback.message}
            </Box>
        </Alert>
    );
}