# language: en

Feature: Video search

  Scenario: Search for a video on YouTube
    Given navigate page="inicial"
    When search query="Playwright tutorial"
    Then verify search results
