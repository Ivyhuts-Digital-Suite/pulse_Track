import axios from "axios";

export const axiosClient = axios.create({
  baseURL: import.meta.env.VITE_API_URL || "/api",
  headers: { "Content-Type": "application/json" },
});

axiosClient.interceptors.request.use((config) => {
  const token = localStorage.getItem("accessToken");
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

export const emailsSentEvent = "emails-sent";

export interface SentEmail {
  recipient: "HOSPITAL" | "INSURER" | "PATIENT" | "UNKNOWN";
  to: string;
  purpose: string;
}

/** The server lists the emails a request sent in a header; they are announced so that they can be confirmed. */
function announceSentEmails(headers: unknown): void {
  const value = (headers as Record<string, unknown> | undefined)?.["x-emails-sent"];
  if (typeof value !== "string") return;
  try {
    window.dispatchEvent(new CustomEvent(emailsSentEvent, { detail: JSON.parse(decodeURIComponent(value)) as SentEmail[] }));
  } catch {
    // A confirmation that cannot be read is not worth failing the request over.
  }
}

axiosClient.interceptors.response.use(
  (response) => {
    announceSentEmails(response.headers);
    return response;
  },
  (error: unknown) => {
    if (axios.isAxiosError(error)) announceSentEmails(error.response?.headers);
    if (axios.isAxiosError(error) && error.response?.status === 401) {
      localStorage.removeItem("accessToken");
      localStorage.removeItem("sessionUser");
      if (window.location.pathname !== "/login") {
        window.location.replace("/login");
      }
    }
    return Promise.reject(error);
  },
);
