import {
    useEffect,
    useMemo,
    useState,
} from "react";

import {
    createApiCooldownObserver,
    getApiCooldownSnapshot,
    areCooldownSnapshotsEqual,
} from "../utils/apiCooldownObserver";

export function useApiCooldown(
    path,
    {
        method = "GET",
        auth = "optional",
        enabled = true,
    } = {}
) {
    const context = useMemo(
        () => ({
            path,
            method,
            auth,
            enabled,
        }),
        [path, method, auth, enabled]
    );

    const [observed, setObserved] = useState(
        () => ({
            context,
            snapshot: getApiCooldownSnapshot(
                context.path,
                context
            ),
        })
    );

    useEffect(() => {
        let active = true;

        const observer = createApiCooldownObserver({
            ...context,

            onChange(snapshot) {
                if (!active) {
                    return;
                }

                setObserved(previous => {
                    if (
                        previous.context === context &&
                        areCooldownSnapshotsEqual(
                            previous.snapshot,
                            snapshot
                        )
                    ) {
                        return previous;
                    }

                    return {
                        context,
                        snapshot,
                    };
                });
            },
        });

        observer.start();

        return () => {
            active = false;
            observer.dispose();
        };
    }, [context]);

    if (observed.context !== context) {
        return getApiCooldownSnapshot(
            context.path,
            context
        );
    }

    return observed.snapshot;
}