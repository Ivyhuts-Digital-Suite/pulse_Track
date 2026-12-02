import type { Request, Response, NextFunction } from "express";
import { getPatientClaimJourneys, type JourneyViewStatus } from "../../services/journey.service";

export async function getJourney(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const requestedStatus = req.query.status;
    if (
      requestedStatus !== undefined &&
      requestedStatus !== "active" &&
      requestedStatus !== "completed"
    ) {
      res.status(400).json({ message: "status must be either active or completed" });
      return;
    }
    const status: JourneyViewStatus = requestedStatus === "completed" ? "completed" : "active";
    const journeys = await getPatientClaimJourneys(req.user!, status);
    res.json(journeys);
  } catch (error) {
    next(error);
  }
}
