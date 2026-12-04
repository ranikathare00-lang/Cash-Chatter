import { Router, type IRouter } from "express";
import healthRouter from "./health";
import authRouter from "./auth";
import authProvidersRouter from "./authProviders";
import storesRouter from "./stores";
import entriesRouter from "./entries";
import analyticsRouter from "./analytics";
import storageRouter from "./storage";
import reportsRouter from "./reports";
import invoicesRouter from "./invoices";
import remindersRouter from "./reminders";
import accountingRouter from "./accounting";
import feedbackRouter from "./feedback";
import accountEmailRouter from "./accountEmail";
import businessRouter from "./business";
import dailyReminderCronRouter from "./dailyReminderCron";

const router: IRouter = Router();

router.use(healthRouter);
router.use(businessRouter);
router.use(authRouter);
router.use(authProvidersRouter);
router.use(storesRouter);
router.use(analyticsRouter);
router.use(entriesRouter);
router.use(storageRouter);
router.use(reportsRouter);
router.use(invoicesRouter);
router.use(remindersRouter);
router.use(accountingRouter);
router.use(feedbackRouter);
router.use(accountEmailRouter);
router.use(dailyReminderCronRouter);

export default router;
