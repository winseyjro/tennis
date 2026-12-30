// A feature may import its own model, lib/, ui/ and packages.
import { createElement } from "react";
import { leaf as format } from "../../lib/format/leaf";
import { leaf as ui } from "../../ui/leaf";
import { leaf as model } from "./model/leaf";
export const value = [createElement, format, ui, model];
