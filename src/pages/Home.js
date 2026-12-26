import { useEffect, useRef, useState } from "react";
import { useGoogleLogin } from "@react-oauth/google";
import { Link, useHref, useLocation, useNavigate } from "react-router-dom";
import { Box, ButtonBase, Tab, Tabs, Typography } from "@mui/material";
import Loader from "../components/Loader.js";
import MyModal from "../components/Modal.js";
import NasheedBoard, { nasheedCardHoverSx } from "../components/NasheedBoard.js";
import Searchbar from "../components/Searchbar.js";
import { apiRequest } from "../utils/apiClient.js";
import { useAuth } from "../components/AuthContext.js";
import SeoHelmet from "../components/SeoHelmet.js";
import {
  alphabetize,
  handleGoogleLogin,
  removeDiacritics,
  SnackbarAlert,
} from "../utils/helperFunctions.js";
import { buildSlideshowModalData } from "../utils/slideshowHelpers.js";

const HomeLibrary = ({
  onPresent,
  presentationDisabled = false,
} = {}) => {
  const navigate = useNavigate();
  const { search, hash, state } = useLocation();
  const homeHref = useHref("/");
  const { user, loggedIn, setLoggedIn, setUser } = useAuth();
  const [loading, setLoading] = useState(true);
  const [nasheeds, setNasheeds] = useState(null);
  const [filteredNasheeds, setFilteredNasheeds] = useState([]);
  const [slideshows, setSlideshows] = useState([]);
  const [filteredSlideshows, setFilteredSlideshows] = useState([]);
  const [activeTab, setActiveTab] = useState("nasheeds");
  const [searchQuery, setSearchQuery] = useState("");
  const [localSelection, setLocalSelection] = useState(null);
  const [showAlert, setShowAlert] = useState(false);
  const [showSessionEnded, setShowSessionEnded] = useState(false);
  const [alertMessage, setAlertMessage] = useState(null);

  const isNasheedTab = activeTab === "nasheeds";
  const results = isNasheedTab ? filteredNasheeds : filteredSlideshows;
  const sharedNasheedKey = new URLSearchParams(search).get("nasheed");
  const selectedNasheed = sharedNasheedKey
    ? nasheeds?.find(({ slug, _id }) => slug === sharedNasheedKey || _id === sharedNasheedKey)
    : localSelection;
  const shareUrl = sharedNasheedKey && selectedNasheed?.isPublic
    ? new URL(
      `${homeHref}?${new URLSearchParams({ nasheed: sharedNasheedKey })}`,
      window.location.origin,
    ).href
    : null;
  const slideshowEmptyMessage = loggedIn && slideshows.length === 0 && !searchQuery.trim()
    ? "You don’t have any slideshows yet"
    : "No slideshows found";
  const createPath = isNasheedTab ? "/create/nasheed" : "/create/slideshow";
  const signInDestination = useRef(null);

  useEffect(() => {
    if (onPresent || !state?.liveSessionEnded) return;
    setShowSessionEnded(true);
    const { liveSessionEnded, ...remainingState } = state;
    navigate({ search, hash }, { replace: true, state: remainingState });
  }, [onPresent, state, navigate, search, hash]);

  const showSignInError = () => {
    setAlertMessage("Couldn’t sign in. Try again.");
    setShowAlert(true);
  };

  const loginToCreate = useGoogleLogin({
    flow: "auth-code",
    onSuccess: async ({ code }) => {
      const destination = signInDestination.current;
      if (await handleGoogleLogin(code, setLoggedIn, setUser)) {
        if (destination) navigate(destination);
      } else {
        showSignInError();
      }
    },
    onError: showSignInError,
  });


  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();

    const requestToken = localStorage.getItem("token");

    const isCurrentRequest = () =>
      !cancelled &&
      !controller.signal.aborted &&
      requestToken === localStorage.getItem("token");

    const fetchNasheeds = async () => {
      setLoading(true);

      // Clear data belonging to the previous session.
      setNasheeds(null);
      setFilteredNasheeds([]);
      setSlideshows([]);
      setFilteredSlideshows([]);
      setLocalSelection(null);

      try {
        const userId = user?.id;

        const requests = [
          apiRequest("/nasheed", {
            auth: userId ? "required" : "none",
            signal: controller.signal,
          }),
        ];

        if (userId) {
          requests.push(
            apiRequest("/slideshow", {
              auth: "required",
              signal: controller.signal,
            })
          );
        }

        const [nasheedData, slideshowData] =
          await Promise.all(requests);

        const { nasheeds: nasheedList } = nasheedData;

        const sorted = [...nasheedList].sort(alphabetize);

        const nasheedMap = Object.fromEntries(
          sorted.map((nasheed) => [
            String(nasheed._id),
            nasheed,
          ])
        );

        let hydratedSlideshows = [];

        if (slideshowData) {
          const rawSlideshows =
            slideshowData.slideshows || [];

          hydratedSlideshows = rawSlideshows
            .map((slideshow) => {
              try {
                return buildSlideshowModalData(
                  slideshow,
                  nasheedMap
                );
              } catch (error) {
                console.error(
                  `Failed to hydrate slideshow: ${slideshow.title}`,
                  error
                );

                return null;
              }
            })
            .filter(Boolean);
        }

        if (!isCurrentRequest()) return;

        setNasheeds(sorted);
        setFilteredNasheeds(sorted);
        setSlideshows(hydratedSlideshows);
        setFilteredSlideshows(hydratedSlideshows);

      } catch (error) {
        if (
          !isCurrentRequest() ||
          error.name === "AbortError" ||
          error.status === 401
        ) {
          return;
        }

        console.error(
          "Failed to fetch homepage data:",
          error
        );

        setAlertMessage(
          error.message || "Failed to fetch homepage data"
        );

        setShowAlert(true);

      } finally {
        if (isCurrentRequest()) {
          setLoading(false);
        }
      }
    };

    fetchNasheeds();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [user?.id]);


  const handleSearch = (search) => {
    setSearchQuery(search);
    const query = removeDiacritics(search).toLowerCase();
    const filteredNasheedList = (nasheeds ?? []).filter((nasheed) =>
      removeDiacritics(nasheed.engTitle).toLowerCase().includes(query),
    );
    const filteredSlideshowList = slideshows.filter((slideshow) =>
      removeDiacritics(slideshow.engTitle).toLowerCase().includes(query),
    );
    setFilteredNasheeds(filteredNasheedList);
    setFilteredSlideshows(filteredSlideshowList);
  };

  const updateNasheedParam = (key) => {
    const params = new URLSearchParams(search);
    if (key) {
      params.set("nasheed", key);
    } else {
      params.delete("nasheed");
    }
    navigate({ search: params.toString(), hash }, { replace: true });
  };

  const handleClick = (index) => () => {
    const selected = results[index];
    if (onPresent) {
      if (presentationDisabled || !selected) return;

      onPresent(selected);
      return;
    }
    const key = selected.slug || selected._id;
    if (isNasheedTab && key) {
      setLocalSelection(null);
      updateNasheedParam(key);
    } else {
      setLocalSelection(selected);
      if (sharedNasheedKey) updateNasheedParam(null);
    }
  };

  const handleClose = () => {
    setLocalSelection(null);
    if (sharedNasheedKey) updateNasheedParam(null);
  };

  const handleSlideshowDeleted = (deletedId) => {
    setSlideshows((prev) =>
      prev.filter((slideshow) => slideshow._id !== deletedId),
    );
    setFilteredSlideshows((prev) =>
      prev.filter((slideshow) => slideshow._id !== deletedId),
    );
    handleClose();
  };

  return (
    <div className={onPresent ? "host-library" : undefined}>
      <SnackbarAlert
        open={showSessionEnded}
        onClose={() => setShowSessionEnded(false)}
        type="info"
        message="This live session has ended"
      />
      {!onPresent && <SeoHelmet
        title={"Discover, Read, and Add Beautiful Nasheeds"}
        description={`Explore spiritually enriching nasheeds across languages. View, edit, and contribute`}
        url={`https://dhikrpedia.com`}
        type="website"
      />}
      {loading ? (
        <Loader />
      ) : (
        <>
          <SnackbarAlert
            open={showAlert}
            onClose={() => setShowAlert(false)}
            type={"error"}
            message={alertMessage}
          />

          <Box
            sx={{
              width: "fit-content",
              mx: "auto",
              mb: 2,
              backgroundColor: "rgba(255,255,255,0.88)",
              borderRadius: "16px",
              p: 0.75,
              boxShadow: "0 10px 24px rgba(0,0,0,0.08)",
            }}
          >
            <Tabs
              value={activeTab}
              onChange={(_, value) => setActiveTab(value)}
              sx={{
                minHeight: 48,
                "& .MuiTab-root": {
                  textTransform: "none",
                  minHeight: 48,
                  minWidth: 120,
                  px: 2.5,
                  py: 1,
                  borderRadius: "12px",
                  fontWeight: 600,
                  fontSize: "1.15rem",
                },
              }}
              TabIndicatorProps={{ style: { display: "none" } }}
            >
              <Tab
                value="nasheeds"
                label="Nasheeds"
                sx={{
                  color:
                    activeTab === "nasheeds" ? "#fff !important" : "#1f2a44",
                  backgroundColor:
                    activeTab === "nasheeds" ? "#1f4b99" : "transparent",
                }}
              />

              <Tab
                value="slideshows"
                label="Slideshows"
                sx={{
                  color:
                    activeTab === "slideshows" ? "#fff !important" : "#1f2a44",
                  backgroundColor:
                    activeTab === "slideshows" ? "#1f4b99" : "transparent",
                }}
              />
            </Tabs>
          </Box>

          <Searchbar
            onSearch={handleSearch}
            placeholder={
              activeTab === "nasheeds"
                ? "Search for a nasheed"
                : "Search for a slideshow"
            }
          />

          {nasheeds && results.length === 0 ? (
            <ButtonBase
              {...(loggedIn
                ? { component: Link, to: createPath }
                : {
                  onClick: () => {
                    signInDestination.current = createPath;
                    loginToCreate();
                  },
                })}
              aria-labelledby="empty-results-action"
              sx={{
                ...nasheedCardHoverSx,
                display: "flex",
                flexDirection: "column",
                width: "fit-content",
                maxWidth: "100%",
                mx: "auto",
                mt: 2,
                px: 3,
                py: 2,
                borderRadius: 2,
                backgroundColor: "rgba(255,255,255,0.92)",
                color: "#1f2a44",
                "&.Mui-focusVisible": { outline: "2px solid #1f4b99", outlineOffset: 2 },
              }}
            >
              <Typography component="span" sx={{ fontSize: "1.6rem" }} role="status">
                {isNasheedTab ? "No nasheeds found" : slideshowEmptyMessage}
              </Typography>
              <Typography
                id="empty-results-action"
                component="span"
                sx={{ color: "primary.main", fontSize: "1.4rem", fontWeight: 500, mt: 0.5 }}
              >
                {isNasheedTab
                  ? (loggedIn ? "Add a new nasheed" : "Sign in to add a nasheed")
                  : (loggedIn ? "Create a slideshow" : "Sign in to create a slideshow")}
              </Typography>
            </ButtonBase>
          ) : (
            <NasheedBoard
              nasheeds={results}
              onClick={handleClick}
              disabled={Boolean(onPresent && presentationDisabled)}
            />
          )}
        </>
      )}
      {!onPresent && selectedNasheed && (
        <MyModal
          open
          onClose={handleClose}
          onSlideshowDeleted={handleSlideshowDeleted}
          nasheed={selectedNasheed}
          shareUrl={shareUrl}
        />
      )}
    </div>
  );
};

const Home = (props) => {
  const { user } = useAuth();

  return (
    <HomeLibrary
      key={user?.id || "anonymous"}
      {...props}
    />
  );
};

export default Home;
