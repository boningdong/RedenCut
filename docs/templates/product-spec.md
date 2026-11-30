# Product spec template

Use this template for the planner's `product-spec.md` in the [agent development workflow](../agent-development-workflow.md#confirm-requirements-with-the-user). Write it so a reader can understand the request without reading the conversation or opening the references.

```markdown
# [Product change or problem]

## Background

Describe what the user was trying to do, what happened, and under what conditions. Explain why it matters. Include the most useful observations or measurements, and distinguish confirmed findings from hypotheses.

### References

- [Issue, original request, or supporting evidence](link)

## Goals and scope

State what should improve, which existing behavior must hold, and what is out of scope.

## Requirements

List the expected behavior and agreed constraints. Give each requirement a name so it can be referenced during review.

## Agreed decisions and mental models

Capture the principles and trade-offs that explain the requirements. Record explicitly agreed design choices and leave other implementation decisions to the implementer.

## Acceptance

Describe how the user or reviewer can tell each outcome is met: the starting conditions, action, and expected result. Include verification limits and link agreed UI references when applicable.

## Open questions

List decisions that still need the user's input, or say there are none.
```
