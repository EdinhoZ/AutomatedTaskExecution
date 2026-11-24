# language: en
Feature: Media playback and interface controls

  Scenario: Play video and toggle audio controls
    Given navigate page="inicial"
    When search query="Lo-Fi Chill Beats"
    And select first result
    Then verify visible element="video player"
    When click element="mute button"
    And press key="k" element="video player"
    And click element="mute button"
    And press key="k" element="video player"
    And wait seconds="10"
    Then verify visible element="video description"
    And verify visible element="side panel"
