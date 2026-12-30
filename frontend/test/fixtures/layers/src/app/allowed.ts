// app/ composes the features, lib/, ui/ and config/.
import { createElement } from "react";
import { leaf as config } from "../config/leaf";
import { leaf as alerts } from "../features/alerts/leaf";
import { leaf as home } from "../features/home/leaf";
import { leaf as auth } from "../lib/auth/leaf";
import { leaf as ui } from "../ui/leaf";
export const value = [createElement, config, alerts, home, auth, ui];
