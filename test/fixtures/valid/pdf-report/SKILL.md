---
name: pdf-report
description: Builds a one-page PDF summary from a CSV file. Use when the user asks for a printable report of tabular data.
tags: [pdf, reporting, csv]
---

# PDF report

## Instructions

1. Read the CSV file with the header row as column names.
2. Compute the row count and the sum of every numeric column.
3. Render the summary with the layout described in [the layout guide](reference.md).

## Examples

Input: `sales.csv` with 120 rows. Output: `sales-summary.pdf` with one table.

## Output

A single PDF file named `<input>-summary.pdf` in the working directory.
