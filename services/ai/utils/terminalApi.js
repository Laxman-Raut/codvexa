import axios from "axios";

const getTerminalBaseUri = () =>
    (process.env.TERMINAL_SERVICE_URI || process.env.TERMINAL_SERVICE || "http://localhost:8005").replace(/\/+$/, "");

export const installProjectDependencies = async (userId, projectId, sessionCookie) => {
    const { data } = await axios.post(
        `${getTerminalBaseUri()}/install-dependencies`,
        { projectId },
        {
            headers: {
                "x-user-id": String(userId),
                ...(sessionCookie ? { cookie: sessionCookie } : {})
            },
            timeout: 330000
        }
    );

    return data;
};
