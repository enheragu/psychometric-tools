# Changelog

All notable changes to this project are documented in this file. The format follows the spirit of
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/): an `[Unreleased]` section plus
versioned, dated entries in reverse-chronological order (SemVer), with changes listed as
flat bullets prefixed by type (`Bugfix:`, `Feature:`, …) rather than grouped into
Added/Changed/Fixed sections. Each release links to its git tag. The versions before this file
existed were reconstructed from the git history.

Versioning note: minor releases mark visible feature jumps; patch releases cover bugfixes and
maintenance updates, including text and style polish that does not change behavior.

## [Unreleased]
- Docs: the README gives the DOI of version 1.7.0, the latest one, as the example of a version DOI.

## [1.7.0](https://github.com/enheragu/psychometric-tools/releases/tag/v1.7.0) - 2026-12-23
- Feature: with fewer than 200 respondents in a group, DIF-AnalysisTool matches them in up to 10 score strata of similar size, which detects more uniform DIF than one stratum per score. A notice says that many items with DIF may still go undetected.
- Change: MH and the Breslow-Day trend test use half of the threshold each by default, because every item has two tests. Fewer items free of DIF are flagged. The full threshold for each test is still available.
- Change: the purification of MH removes the item with the smallest p in each iteration, instead of the one with the largest odds ratio, and corrects for multiple comparisons.
- UI: the icons, the cards of the landing page, and the preview images have the same colors as the pages.
- Bugfix: the Breslow-Day trend test depended on where the scale of the answers starts and flagged too many polytomous items free of DIF, above all in small samples. The scores are now centered, as in the correction of Tarone (1985). Verdicts can change.
- Bugfix: MH tested the items removed by the purification again, with a score that left them out, so items free of DIF could be flagged when the groups differ in the trait. They now keep the result of the iteration that removed them.
- Bugfix: in MH + TSW, an item that MH found free of DIF could appear with DIF in the table of TSW. The anchors are now exactly the items without DIF in the combined test of MH and Breslow-Day.

## [1.6.0](https://github.com/enheragu/psychometric-tools/releases/tag/v1.6.0) - 2026-12-23
- Feature: TSW alone chooses its anchor items with the iterative forward MPT method (Kopf, Zeileis, and Strobl, 2015). The previous search used all the other items as anchors, which flags items free of DIF when DIF favors one group. Verdicts can change.
- Feature: MH is combined with the Breslow-Day trend test, which detects the nonuniform DIF that MH misses, also in polytomous items. Verdicts can change, and the items it flags no longer serve as TSW anchors.
- Feature: the exports of DIF-AnalysisTool say which groups and level each result compares, and there is a CSV for each dimension.
- Feature: DIF-AccumulationTool simulates in the background, about 30 times faster, with its progress and a button to cancel. It also honors its maximum of 10 000 simulations, which was cut at 1000.
- Feature: DIF-AccumulationTool says when the results no longer match the configuration, and its exports add the number of simulations, the means, and the effect size.
- Feature: every chart opens in a window with zoom.
- Feature: C-NRSBTool shows the country names in Spanish in the Spanish version.
- Change: MH for dichotomous items corrects for multiple comparisons with Holm instead of Bonferroni, like polytomous items and TSW. It can only flag more items.
- Change: the exports of C-NRSBTool lose two fields that always had the same value.
- Performance: TSW and its anchor search run several times faster, with only small numerical differences in the results.
- Performance: the map of C-NRSBTool is 25 times lighter and no longer depends on another server.
- UI: the three tools use the same pieces of the shared theme (run button, tables, tabs, notices), so they look and behave alike, also on phones, with the keyboard, and in the dark theme. Errors appear on the page instead of in browser dialogs.
- UI: the tables of DIF-AnalysisTool start with the verdict and the tests, with a glossary of the columns, and show small p-values in scientific notation instead of 0.0000.
- UI: the map of C-NRSBTool takes the whole width on phones, where it was too narrow to use, and the wheel zooms it only after a click, so it no longer traps the page.
- UI: the list of countries of C-NRSBTool can be filtered by ISO code, and a country marked in it no longer jumps to the top.
- Bugfix: in MH + TSW, the tests of each item compared it with the wrong model, so items free of DIF could appear significant. They now agree with mirt on the examples. The verdicts do not change.
- Bugfix: UDTFR, a test-level effect size of TSW, let items with DIF in opposite directions cancel each other out. It is now the sum of UIDN, as in mirt. The verdicts do not change.
- Bugfix: the help of SIDS gave its sign the wrong way around. Positive values mean higher expected scores in the focal group.
- Bugfix: DIF-AnalysisTool ignored the nested variable when comparing with all the other groups, and took empty cells as one more group.
- Bugfix: DIF-AnalysisTool kept the results of the previous file after loading another one, and canceling an analysis did not stop the loading of Python.
- Bugfix: DIF-AccumulationTool erased the parameters already entered when the number of items changed, rounded the thresholds to two decimals, and accepted pasted items with impossible values.
- Bugfix: each cumulative curve of DIF-AccumulationTool had the name of the category below its own (P≥1 instead of P≥2).
- Bugfix: C-NRSBTool counted territories without HDI data that the analysis left out, and took an incomplete name as the first country that starts like it. It now says which names it does not add.
- Bugfix: the exports of C-NRSBTool drew new random subsamples, so their figures could differ from the ones on the page.
- Bugfix: the number fields of the DIF tools use a decimal point in every browser, and the arrows of the p-value threshold no longer skip 0.01 and 0.05.
- Bugfix: parts of the Spanish version were still in English, and two labels showed their internal key.
- Bugfix: search engines got wrong addresses for the English and Spanish versions of the pages.
- Docs: script that reproduces the item tests of MH + TSW with mirt, so the table can be checked.
- Docs: clearer texts in the three tools, with the English and the Spanish in sync, and a shorter form to report a problem.
- Docs: the affiliations in the citation metadata are in Spanish, as both universities ask for in publications.

## [1.5.0](https://github.com/enheragu/psychometric-tools/releases/tag/v1.5.0) - 2026-11-06
- License: the code is released under the MIT License, except the C-NRSBTool country indicators, which keep the licenses of UNDP and the World Bank (v1.0.0 was deposited in Zenodo under CC BY 4.0).
- Data: DIF-AnalysisTool examples are now synthetic, with DIF built into known items so results can be checked. The previous files, and two result tables the tool did not use, were removed because their terms do not clearly allow redistribution.
- Bugfix: TSW stopped with an error on any polytomous data since v1.4.0, because the starting point of the fit carried only two parameters per item. Those analyses run again; dichotomous items are unaffected.
- Bugfix: the logistic regression of C-NRSBTool stopped before reaching the maximum-likelihood estimate, so coefficients and p-values were wrong, and a clear relationship could appear not significant (in one 20-country list, p = .071 becomes p < .001). It now fits by IRLS. When the groups are separated and that estimate does not exist, it uses Firth's penalized likelihood and says so. Lists with a single selected or non-selected country are not fitted.
- Docs: DIF-AnalysisTool described MH + TSW as recomputing anchors, but it takes the items free of DIF in MH as fixed anchors, so the verdict comes from MH. The description now says so.
- Docs: citation metadata, Zenodo DOI badge, *How to cite* section and this changelog.

## [1.4.2](https://github.com/enheragu/psychometric-tools/releases/tag/v1.4.2) - 2026-10-26
- Bugfix: the landing page was blank in production after the July theme refactor, because its engine was loaded from a path that does not exist on the published site; it now loads through the shared theme. Also fixed the URL of the C-NRSBTool zoom plugin.
- Refactor: more of the layout, widgets and styles come from the shared theme, removing duplicated code.
- Data: HDI and income-group snapshots refreshed by the scheduled update.

## [1.4.1](https://github.com/enheragu/psychometric-tools/releases/tag/v1.4.1) - 2026-05-29
- UI: common "Psychometric Tools" supertitle in the tool headers and text sizes taken from the shared theme.
- Bugfix: asset paths of the online version.
- Cleanup: removed local style fallbacks that could drift out of sync with the theme.

## [1.4.0](https://github.com/enheragu/psychometric-tools/releases/tag/v1.4.0) - 2026-05-17
- DIF-AnalysisTool: Mantel-Haenszel engine rewritten with a generalized multi-group statistic and Holm correction, fixing wrong results in some designs.
- DIF-AnalysisTool: TSW reworked to reproduce reference results computed in R; when both methods run, TSW can take the items that Mantel-Haenszel finds free of DIF as anchors.
- Feature: DIF-AnalysisTool exports results as CSV/JSON, can cancel a running analysis, warns before large datasets, and adds a lighter example.
- Bugfix: the three tools appear in the landing page and in the menu, in the right order.

## [1.3.0](https://github.com/enheragu/psychometric-tools/releases/tag/v1.3.0) - 2026-05-04
- Feature: new DIF-AnalysisTool, which detects Differential Item Functioning with Mantel-Haenszel and TSW likelihood-ratio tests with iterative purification, for multiple and nested groups, running entirely in the browser. Includes example datasets.
- UI: og-images, favicons, sitemap and related-work references updated for the new tool; abbreviations in the translated texts show their full name on hover.
- Bugfix: the scheduled HDI update pointed to wrong paths and never ran; it now runs and also updates the income groups.

## [1.2.0](https://github.com/enheragu/psychometric-tools/releases/tag/v1.2.0) - 2026-04-30
- Feature: DIF-AccumulationTool can repeat the simulation up to 1000 times and averages the results.
- UI: plots are read-only in the compact view and support pan, zoom and reset when maximized; smoother violin plots and better placed status messages.
- Docs: rewritten introductions and usage instructions, with rich-text formatting.
- Change: C-NRSBTool reports the odds ratio per 0.01 HDI, exp(β₁/100), instead of per whole unit, which spans the entire HDI scale.
- Bugfix: switching language re-renders the tools correctly.

## [1.1.0](https://github.com/enheragu/psychometric-tools/releases/tag/v1.1.0) - 2026-04-12
- Feature: C-NRSBTool also analyzes World Bank income groups, with an HDI/income color mode in the country map.
- Feature: DIF-AccumulationTool supports dichotomous items (2PL model, with its own example) and reports the group difference as Cohen's d.

## [1.0.1](https://github.com/enheragu/psychometric-tools/releases/tag/v1.0.1) - 2026-04-06
- Cleanup: removed mlv-tools code that was bundled in this repository and outdated related-work entries.

## [1.0.0](https://github.com/enheragu/psychometric-tools/releases/tag/v1.0.0) - 2026-03-22
- First release: a landing page that brings together C-NRSBTool and DIF-AccumulationTool on the shared tool theme. Archived in Zenodo by manual upload, [10.5281/zenodo.19163769](https://doi.org/10.5281/zenodo.19163769).
