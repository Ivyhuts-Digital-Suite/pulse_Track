type ExpressApp = typeof import("../hospital-claim-saas/backend/src/app.js").app;
type ApiRequest = Parameters<ExpressApp>[0];
type ApiResponse = Parameters<ExpressApp>[1];

export default async function handler(req: ApiRequest, res: ApiResponse): Promise<void> {
  const mongoUri = process.env.MONGODB_URI ?? process.env.MONGO_URI;
  if (!mongoUri?.trim()) {
    res.status(503).json({ message: "MongoDB is not configured. Set MONGODB_URI in the Vercel environment." });
    return;
  }

  let database: typeof import("../hospital-claim-saas/backend/src/config/db.js");
  try {
    database = await import("../hospital-claim-saas/backend/src/config/db.js");
  } catch (error) {
    console.error("API database configuration failed", error);
    res.status(500).json({ message: "API configuration failed. Check the backend environment variables." });
    return;
  }

  try {
    await database.connectDB();
  } catch (error) {
    console.error("MongoDB connection failed", error);
    res.status(503).json({ message: "MongoDB is unavailable. Check MONGODB_URI and Atlas network access." });
    return;
  }

  try {
    const { seedDemoUsersIfDatabaseEmpty } = await import("../hospital-claim-saas/backend/src/services/demoSeed.service.js");
    await seedDemoUsersIfDatabaseEmpty();
  } catch (error) {
    console.error("Database initialization failed", error);
    res.status(503).json({ message: "Database initialization failed. Check MongoDB availability and permissions." });
    return;
  }

  try {
    const { app } = await import("../hospital-claim-saas/backend/src/app.js");
    app(req, res);
  } catch (error) {
    console.error("API request initialization failed", error);
    if (!res.headersSent) {
      res.status(500).json({ message: "API request initialization failed." });
    }
  }
}
