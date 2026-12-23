#!/usr/bin/env Rscript
# Item tests of the MH + TSW mode of DIF-AnalysisTool, computed with mirt so its table can be checked.
#
# Fits the anchored multigroup model for each dimension (items named LetterNumber) and tests every
# item against it: items with DIF are constrained again one at a time (scheme = 'add') and anchors
# are freed one at a time (scheme = 'drop'). The output has one row per item, with p adjusted by
# Holm within the dimension as in the tool.
#
# Usage:
#   Rscript scripts/compare_with_mirt.R <file.csv> <group column> <reference group> <items with DIF> [column=level]
# Examples:
#   Rscript scripts/compare_with_mirt.R sample_data/synthetic_dichotomous.csv group reference A2,A4,A6,A8
#   Rscript scripts/compare_with_mirt.R sample_data/synthetic_polytomous.csv group reference A2,A4,A6,B3 region=North

suppressPackageStartupMessages(library(mirt))

args <- commandArgs(trailingOnly = TRUE)
if (length(args) < 4) stop("Usage: compare_with_mirt.R <file.csv> <group column> <reference group> <items with DIF> [column=level]")
data <- read.csv(args[1], stringsAsFactors = FALSE)
if (length(args) >= 5) {
  nested <- strsplit(args[5], "=", fixed = TRUE)[[1]]
  data <- data[as.character(data[[nested[1]]]) == nested[2], ]
}
group <- as.character(data[[args[2]]])
group <- factor(group, levels = c(args[3], setdiff(unique(group), args[3])))
dif_items <- strsplit(args[4], ",", fixed = TRUE)[[1]]

item_columns <- grep("^[A-Za-z][0-9]+$", names(data), value = TRUE)
dimensions <- split(item_columns, substr(item_columns, 1, 1))

test_items <- function(model, items, scheme, which_par) {
  if (length(items) == 0) return(NULL)
  tests <- DIF(model, which.par = which_par, scheme = scheme, items2test = items, p.adjust = "none", verbose = FALSE)
  # mirt reports SABIC(freed) - SABIC(constrained); the tool shows the opposite difference.
  data.frame(item = rownames(tests), G2 = tests$X2, df = tests$df, delta_SABIC = -tests$SABIC)
}

cat("dimension,item,role,G2,df,p,p_holm,delta_SABIC,base_logLik,mean_focal,var_focal\n")
for (dimension in names(dimensions)) {
  items <- dimensions[[dimension]]
  responses <- data[, items]
  anchors <- setdiff(items, dif_items)
  flagged <- intersect(items, dif_items)
  if (length(flagged) == 0 || length(anchors) == 0) {
    message("Dimension ", dimension, ": skipped, the anchored mode needs both anchors and items with DIF.")
    next
  }
  n_categories <- max(apply(responses, 2, function(x) length(unique(x))))
  which_par <- c("a1", paste0("d", seq_len(n_categories - 1)))
  model <- multipleGroup(responses, 1, group = group, itemtype = "graded",
                         invariance = c(anchors, "free_means", "free_var"), verbose = FALSE)
  tests <- rbind(test_items(model, flagged, "add", which_par), test_items(model, anchors, "drop", which_par))
  tests$role <- ifelse(tests$item %in% flagged, "dif", "anchor")
  tests$p <- pchisq(tests$G2, tests$df, lower.tail = FALSE)
  tests$p_holm <- p.adjust(tests$p, method = "holm")
  tests <- tests[match(items, tests$item), ]
  focal <- coef(model, simplify = TRUE)[[2]]
  for (i in seq_len(nrow(tests))) {
    cat(sprintf("%s,%s,%s,%.4f,%d,%.6g,%.6g,%.3f,%.4f,%.5f,%.5f\n", dimension, tests$item[i], tests$role[i],
                tests$G2[i], tests$df[i], tests$p[i], tests$p_holm[i], tests$delta_SABIC[i],
                logLik(model), focal$means[1], focal$cov[1]))
  }
}
